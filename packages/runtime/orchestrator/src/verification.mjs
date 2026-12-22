/** @copyright Copyright (c) 2026 LindemannRock */
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {DIGEST_PATTERN, EVENT_FORMAT, EVENT_TYPES, ID_PATTERN, MAX_REASON_LENGTH, VERSION} from './constants.mjs';
import {validateAuthority, validateProfile} from './contracts.mjs';
import {digestBytes, digestRecord} from './digests.mjs';
import {OrchestratorError} from './errors.mjs';

function exactRecord(value, keys, code) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new OrchestratorError(code, 4);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, i) => key !== expected[i])) {
    throw new OrchestratorError(code, 4);
  }
}

function artifact(value, code) {
  exactRecord(value, ['digest', 'size'], code);
  if (!DIGEST_PATTERN.test(value.digest) || !Number.isSafeInteger(value.size) || value.size < 0) {
    throw new OrchestratorError(code, 4);
  }
}

function id(value, code) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) throw new OrchestratorError(code, 4);
}

function eventShape(event) {
  exactRecord(event, ['format', 'version', 'runId', 'sequence', 'previousEventDigest', 'type', 'payload'], 'run.event-invalid');
  if (event.format !== EVENT_FORMAT || event.version !== VERSION) throw new OrchestratorError('run.event-version', 4);
  id(event.runId, 'run.id-invalid');
  if (!EVENT_TYPES.includes(event.type)) throw new OrchestratorError('run.event-type', 4);
  if (!Number.isSafeInteger(event.sequence) || event.sequence < 0) throw new OrchestratorError('run.event-sequence', 4);
  if (event.previousEventDigest !== null && !DIGEST_PATTERN.test(event.previousEventDigest)) {
    throw new OrchestratorError('run.event-link', 4);
  }
}

export function verifyRunHistory(events, objectBytesByDigest) {
  if (!Array.isArray(events) || events.length === 0 || !(objectBytesByDigest instanceof Map)) {
    throw new OrchestratorError('run.history-invalid', 4);
  }
  let state;
  let previous = null;
  let implementer = null;
  let resultArtifact = null;
  let decision = null;
  let authority;
  let profile;
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    eventShape(event);
    if (event.sequence !== index || event.previousEventDigest !== previous) throw new OrchestratorError('run.event-chain', 4);
    const eventDigest = digestRecord(event);
    previous = eventDigest;
    if (index === 0) {
      if (event.type !== 'authorized') throw new OrchestratorError('run.first-event', 4);
      exactRecord(event.payload, ['profile', 'authority', 'baselineCapture', 'workflowId'], 'run.authorized-invalid');
      artifact(event.payload.profile, 'run.profile-reference');
      artifact(event.payload.authority, 'run.authority-reference');
      artifact(event.payload.baselineCapture, 'run.capture-reference');
      id(event.payload.workflowId, 'run.workflow-id');
      const expectedRunId = `run-${digestRecord(event.payload).slice('sha256:'.length, 'sha256:'.length + 40)}`;
      if (event.runId !== expectedRunId) throw new OrchestratorError('run.id-binding', 4);
      for (const reference of [event.payload.profile, event.payload.authority, event.payload.baselineCapture]) {
        const bytes = objectBytesByDigest.get(reference.digest);
        if (bytes === undefined || bytes.length !== reference.size || digestBytes(bytes) !== reference.digest) {
          throw new OrchestratorError('run.object-invalid', 4);
        }
      }
      try {
        const profileText = objectBytesByDigest.get(event.payload.profile.digest).toString('utf8');
        const authorityText = objectBytesByDigest.get(event.payload.authority.digest).toString('utf8');
        const captureText = objectBytesByDigest.get(event.payload.baselineCapture.digest).toString('utf8');
        profile = validateProfile(JSON.parse(profileText));
        authority = validateAuthority(JSON.parse(authorityText));
        const capture = JSON.parse(captureText);
        if (
          stableStringify(profile) !== profileText ||
          stableStringify(authority) !== authorityText ||
          stableStringify(capture) !== captureText
        ) throw new Error('canonical');
        if (
          authority.profileId !== profile.id ||
          authority.workflowId !== event.payload.workflowId ||
          authority.profileDigest !== event.payload.profile.digest ||
          authority.baselineSnapshot !== capture?.repositoryState?.resultSnapshot ||
          !profile.workflows.some(({id}) => id === authority.workflowId)
        ) throw new Error('binding');
      } catch {
        throw new OrchestratorError('run.authority-binding', 4);
      }
      state = 'externally-authorized';
      continue;
    }
    if (event.runId !== events[0].runId) throw new OrchestratorError('run.id-mismatch', 4);
    if (event.type === 'began' && state === 'externally-authorized') {
      exactRecord(event.payload, ['implementer'], 'run.begin-invalid');
      id(event.payload.implementer, 'run.implementer-invalid');
      implementer = event.payload.implementer;
      state = 'in-progress';
    } else if (event.type === 'submitted' && state === 'in-progress') {
      exactRecord(event.payload, ['implementer', 'result'], 'run.submit-invalid');
      id(event.payload.implementer, 'run.implementer-invalid');
      if (event.payload.implementer !== implementer) throw new OrchestratorError('run.implementer-mismatch', 4);
      artifact(event.payload.result, 'run.result-reference');
      resultArtifact = event.payload.result;
      state = 'awaiting-validation';
    } else if (event.type === 'validated' && state === 'awaiting-validation') {
      exactRecord(event.payload, ['validator', 'decision', 'report', 'resultDigest'], 'run.validation-invalid');
      id(event.payload.validator, 'run.validator-invalid');
      if (event.payload.validator === implementer) throw new OrchestratorError('run.actor-separation', 4);
      if (!['valid', 'invalid'].includes(event.payload.decision) || event.payload.resultDigest !== resultArtifact.digest) {
        throw new OrchestratorError('run.validation-binding', 4);
      }
      artifact(event.payload.report, 'run.report-reference');
      decision = event.payload.decision;
      state = decision === 'valid' ? 'validated' : 'validation-rejected';
    } else if (event.type === 'interrupted' && ['externally-authorized', 'in-progress', 'awaiting-validation'].includes(state)) {
      exactRecord(event.payload, ['actor', 'reason'], 'run.interruption-invalid');
      id(event.payload.actor, 'run.actor-invalid');
      if (
        typeof event.payload.reason !== 'string' || event.payload.reason.trim() !== event.payload.reason ||
        event.payload.reason.length === 0 || [...event.payload.reason].length > MAX_REASON_LENGTH ||
        /[\u0000-\u001f\u007f]/u.test(event.payload.reason)
      ) throw new OrchestratorError('run.reason-invalid', 4);
      state = 'interrupted';
    } else {
      throw new OrchestratorError('run.transition-invalid', 4);
    }
  }
  for (const reference of [resultArtifact, events.at(-1)?.type === 'validated' ? events.at(-1).payload.report : null]) {
    if (reference === null) continue;
    const bytes = objectBytesByDigest.get(reference.digest);
    if (bytes === undefined || bytes.length !== reference.size || digestBytes(bytes) !== reference.digest) {
      throw new OrchestratorError('run.object-invalid', 4);
    }
  }
  return Object.freeze({
    runId: events[0].runId,
    state,
    decision,
    workflowId: events[0].payload.workflowId,
    profileId: profile.id,
    authorityId: authority.id,
    baselineSnapshot: authority.baselineSnapshot,
    eventCount: events.length,
    headEventDigest: previous,
    resultDigest: resultArtifact?.digest ?? null,
  });
}

export function canonicalRunHistory(events) {
  return stableStringify(events);
}
