/** @copyright Copyright (c) 2026 LindemannRock */
import {captureGitWorktreeTransition} from '@proof-carrying-workflows/git-adapter';
import {canonicalize} from '@proof-carrying-workflows/kernel';
import {EVENT_FORMAT, ID_PATTERN, MAX_INPUT_BYTES, MAX_REASON_LENGTH, VERSION} from './constants.mjs';
import {computeProfileDigest, validateAuthority, validateProfile} from './contracts.mjs';
import {digestRecord} from './digests.mjs';
import {OrchestratorError} from './errors.mjs';
import {canonicalExistingDirectory, isInside} from './files.mjs';
import {
  appendEventLocked,
  createRun,
  initializeRunStore,
  openWritableRunStore,
  resolveStorePath,
  storeObject,
  storeRecord,
  withRunLock,
} from './store.mjs';
import {readReferencedObjects, readRun} from './store-read.mjs';
import {verifyRunHistory} from './verification.mjs';

function actor(value, code) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) throw new OrchestratorError(code);
}

function event(runId, sequence, previousEventDigest, type, payload) {
  return canonicalize({format: EVENT_FORMAT, version: VERSION, runId, sequence, previousEventDigest, type, payload});
}

function runIdFor(authorizedPayload) {
  return `run-${digestRecord(authorizedPayload).slice('sha256:'.length, 'sha256:'.length + 40)}`;
}

async function verified(root, runId) {
  const {events} = await readRun(root, runId);
  return {events, summary: verifyRunHistory(events, await readReferencedObjects(root, events))};
}

export async function startRun({profile, workflowId, targetPath, authority, storePath}) {
  const normalizedProfile = validateProfile(profile);
  const normalizedAuthority = validateAuthority(authority);
  if (!normalizedProfile.workflows.some(({id}) => id === workflowId)) throw new OrchestratorError('run.workflow-not-declared');
  if (
    normalizedAuthority.profileId !== normalizedProfile.id ||
    normalizedAuthority.profileDigest !== computeProfileDigest(normalizedProfile) ||
    normalizedAuthority.workflowId !== workflowId
  ) throw new OrchestratorError('run.authority-mismatch');
  const target = await canonicalExistingDirectory(targetPath, 'run.target-invalid');
  const store = await resolveStorePath(storePath);
  if (isInside(target, store) || isInside(store, target)) throw new OrchestratorError('run.store-overlaps-target');
  const capture = await captureGitWorktreeTransition({repositoryPath: target, baselineRevision: 'HEAD'});
  if (capture.repositoryState.resultSnapshot !== normalizedAuthority.baselineSnapshot) {
    throw new OrchestratorError('run.baseline-mismatch');
  }
  const root = await initializeRunStore(storePath);
  const profileReference = await storeRecord(root, normalizedProfile);
  const authorityReference = await storeRecord(root, normalizedAuthority);
  const captureReference = await storeRecord(root, capture);
  const authorizedPayload = canonicalize({
    authority: authorityReference,
    baselineCapture: captureReference,
    profile: profileReference,
    workflowId,
  });
  const runId = runIdFor(authorizedPayload);
  const first = event(runId, 0, null, 'authorized', authorizedPayload);
  await createRun(root, runId, first);
  return (await verified(root, runId)).summary;
}

async function transition(storePath, runId, expectedState, type, makePayload) {
  const root = await openWritableRunStore(storePath);
  return withRunLock(root, runId, async () => {
    const current = await verified(root, runId);
    if (!expectedState.includes(current.summary.state)) throw new OrchestratorError('run.transition-invalid', 3);
    const payload = await makePayload(root, current);
    const next = event(runId, current.events.length, digestRecord(current.events.at(-1)), type, payload);
    await appendEventLocked(root, runId, next);
    return (await verified(root, runId)).summary;
  });
}

export async function beginRun({storePath, runId, implementer}) {
  actor(implementer, 'run.implementer-invalid');
  return transition(storePath, runId, ['externally-authorized'], 'began', async () => ({implementer}));
}

export async function submitRun({storePath, runId, implementer, resultBytes}) {
  actor(implementer, 'run.implementer-invalid');
  if (!Buffer.isBuffer(resultBytes) || resultBytes.length > MAX_INPUT_BYTES) throw new OrchestratorError('run.result-invalid');
  return transition(storePath, runId, ['in-progress'], 'submitted', async (root, current) => {
    if (current.events[1].payload.implementer !== implementer) throw new OrchestratorError('run.implementer-mismatch', 3);
    return {implementer, result: await storeObject(root, resultBytes)};
  });
}

export async function validateRun({storePath, runId, validator, decision, reportBytes}) {
  actor(validator, 'run.validator-invalid');
  if (!['valid', 'invalid'].includes(decision)) throw new OrchestratorError('run.decision-invalid');
  if (!Buffer.isBuffer(reportBytes) || reportBytes.length > MAX_INPUT_BYTES) throw new OrchestratorError('run.report-invalid');
  return transition(storePath, runId, ['awaiting-validation'], 'validated', async (root, current) => {
    if (current.events[1].payload.implementer === validator) throw new OrchestratorError('run.actor-separation', 3);
    return {
      decision,
      report: await storeObject(root, reportBytes),
      resultDigest: current.summary.resultDigest,
      validator,
    };
  });
}

export async function interruptRun({storePath, runId, actorId, reason}) {
  actor(actorId, 'run.actor-invalid');
  if (
    typeof reason !== 'string' || reason.trim() !== reason || reason.length === 0 ||
    [...reason].length > MAX_REASON_LENGTH || /[\u0000-\u001f\u007f]/u.test(reason)
  ) throw new OrchestratorError('run.reason-invalid');
  return transition(storePath, runId, ['externally-authorized', 'in-progress', 'awaiting-validation'], 'interrupted', async () => ({
    actor: actorId,
    reason,
  }));
}
