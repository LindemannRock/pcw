/** @copyright Copyright (c) 2026 LindemannRock */
import {
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
} from 'node:fs/promises';
import {
  constants as filesystemConstants,
} from 'node:fs';
import {isAbsolute, join, resolve} from 'node:path';

import {
  createExternalRuntimeAttestation,
  validateExternalRuntimeSigningAuthority,
} from '@proof-carrying-workflows/authenticated-provenance/runtime-v2';
import {evidenceRecordsFromArtifact, verifyEvidenceRunArtifact} from '@proof-carrying-workflows/evidence/verification';
import {evidenceRecordSetDigest} from '@proof-carrying-workflows/linked-proof';
import {canonicalize, compareStrings} from '@proof-carrying-workflows/kernel';

import {
  buildExternalRuntimeEnvelope,
  buildExternalRuntimeObservation,
  buildExternalRuntimeObservationFromEvidence,
  computeExternalRuntimeAuthorityDigest,
  externalRuntimeSubject,
  validatePlanAgainstAuthority,
  zeroResidueDigest,
} from './contracts.mjs';
import {CHALLENGE_PATTERN, DIGEST_PATTERN, JOURNAL_CONTENT_FORMAT, JOURNAL_FORMAT, RESOURCE_KINDS, VERSION} from './constants.mjs';
import {digestValue} from './digests.mjs';
import {asExternalRuntimeError, ExternalRuntimeError} from './errors.mjs';
import {isRecord, requireExactRecord, requireValue} from './structure.mjs';

const RUNNER_FAILURE_CODES = new Set([
  'external-runtime.launch-failed', 'external-runtime.runtime-failed',
  'external-runtime.timeout', 'external-runtime.output-overflow',
  'external-runtime.oom', 'external-runtime.signal',
  'external-runtime.engine-lost', 'external-runtime.candidate-drift',
  'external-runtime.provenance-drift', 'external-runtime.runtime-drift',
  'external-runtime.sentinel-invalid',
  'external-runtime.unjournaled-resource', 'external-runtime.detached-resource',
]);
const EVIDENCE_FAILURE_CODES = new Map([
  ['evidence.check-timeout', 'external-runtime.timeout'],
  ['evidence.check-output-overflow', 'external-runtime.output-overflow'],
  ['evidence.check-signaled', 'external-runtime.signal'],
  ['evidence.interrupted', 'external-runtime.signal'],
  ['evidence.check-launch-failed', 'external-runtime.launch-failed'],
  ['evidence.executable-invalid', 'external-runtime.provenance-drift'],
  ['evidence.repository-changed', 'external-runtime.candidate-drift'],
  ['evidence.baseline-mismatch', 'external-runtime.candidate-drift'],
  ['evidence.capture-failed', 'external-runtime.candidate-drift'],
  ['evidence.cleanup-failed', 'external-runtime.runtime-failed'],
  ['evidence.check-io-failed', 'external-runtime.runtime-failed'],
  ['evidence.run-failed', 'external-runtime.runtime-failed'],
]);
const JOURNAL_TRANSITIONS = new Set([
  'run-intent', 'preflight-collision', 'preflight-confirmed',
  'resource-create-intent', 'resource-created', 'execution-started',
  'execution-finished', 'cleanup-started', 'resource-discovered',
  'resource-stop-intent', 'resource-stopped', 'resource-kill-intent',
  'resource-killed', 'resource-wait-intent', 'resource-waited',
  'resource-remove-intent', 'resource-removed', 'resource-force-removed',
  'cleanup-confirmed', 'cleanup-pending', 'cleanup-failed',
  'run-failed', 'run-completed', 'recovery-completed',
]);
const NOFOLLOW = filesystemConstants.O_NOFOLLOW;

function canonicalAbsolutePath(path, code) {
  requireValue(
    typeof path === 'string' && isAbsolute(path) && path !== '/' && resolve(path) === path,
    code,
  );
  return path;
}

async function safeJournalDirectory(path) {
  canonicalAbsolutePath(path, 'external-runtime.input-invalid');
  const components = path.split('/').filter(Boolean);
  let current = '/';
  for (const component of components) {
    current = join(current, component);
    let metadata;
    try {
      metadata = await lstat(current);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      try {
        await mkdir(current, {mode: 0o700});
      } catch (mkdirError) {
        if (mkdirError?.code !== 'EEXIST') throw mkdirError;
      }
      metadata = await lstat(current);
    }
    requireValue(metadata.isDirectory() && !metadata.isSymbolicLink(), 'external-runtime.journal-path-invalid');
    requireValue(await realpath(current) === current, 'external-runtime.journal-path-invalid');
  }
  return path;
}

function requireAdapter(adapter) {
  requireValue(isRecord(adapter), 'external-runtime.adapter-invalid');
  for (const name of ['inventory', 'create', 'execute', 'stop', 'kill', 'wait', 'remove']) {
    requireValue(typeof adapter[name] === 'function', 'external-runtime.adapter-invalid');
  }
  return adapter;
}

function journalName(challenge) {
  return `${digestValue({challenge}).slice('sha256:'.length)}.ndjson`;
}

async function syncDirectory(path) {
  const handle = await open(path, filesystemConstants.O_RDONLY | filesystemConstants.O_DIRECTORY | NOFOLLOW);
  try { await handle.sync(); } finally { await handle.close(); }
}

function eventPreimage(event) {
  return canonicalize({
    version: VERSION,
    format: JOURNAL_FORMAT,
    sequence: event.sequence,
    challenge: event.challenge,
    ownershipLabel: event.ownershipLabel,
    transition: event.transition,
    resource: event.resource,
    previousDigest: event.previousDigest,
  });
}

class Journal {
  constructor(path, challenge, ownershipLabel, events = []) {
    this.path = path;
    this.challenge = challenge;
    this.ownershipLabel = ownershipLabel;
    this.events = events;
  }

  async append(transition, resource = null) {
    const previousDigest = this.events.at(-1)?.integrity.digest ?? null;
    const preimage = eventPreimage({
      sequence: this.events.length + 1,
      challenge: this.challenge,
      ownershipLabel: this.ownershipLabel,
      transition,
      resource,
      previousDigest,
    });
    const event = canonicalize({...preimage, integrity: {
      algorithm: 'sha256',
      preimageFormat: JOURNAL_CONTENT_FORMAT,
      digest: digestValue(preimage),
    }});
    const handle = await open(this.path, filesystemConstants.O_WRONLY | filesystemConstants.O_APPEND | NOFOLLOW, 0o600);
    try {
      const metadata = await handle.stat();
      requireValue(metadata.isFile(), 'external-runtime.journal-path-invalid');
      await handle.writeFile(`${JSON.stringify(event)}\n`, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    this.events.push(event);
    return event;
  }
}

function validateJournalEvent(event, previous, index) {
  requireExactRecord(event, ['version', 'format', 'sequence', 'challenge', 'ownershipLabel', 'transition', 'resource', 'previousDigest', 'integrity'], 'external-runtime.journal-invalid');
  requireValue(event.version === VERSION && event.format === JOURNAL_FORMAT && event.sequence === index + 1, 'external-runtime.journal-invalid');
  requireValue(
    typeof event.challenge === 'string' &&
    CHALLENGE_PATTERN.test(event.challenge) &&
    event.ownershipLabel === `pcw-external-runtime:${event.challenge}` &&
    JOURNAL_TRANSITIONS.has(event.transition),
    'external-runtime.journal-invalid',
  );
  requireValue(event.resource === null || (isRecord(event.resource) && RESOURCE_KINDS.includes(event.resource.kind) && typeof event.resource.id === 'string'), 'external-runtime.journal-invalid');
  requireValue(event.transition.startsWith('resource-') === (event.resource !== null), 'external-runtime.journal-invalid');
  if (event.resource !== null) {
    requireExactRecord(event.resource, ['id', 'kind', 'ownershipLabel'], 'external-runtime.journal-invalid');
    requireValue(event.resource.ownershipLabel === event.ownershipLabel, 'external-runtime.journal-invalid');
  }
  requireValue(event.previousDigest === (previous?.integrity.digest ?? null), 'external-runtime.journal-invalid');
  requireExactRecord(event.integrity, ['algorithm', 'preimageFormat', 'digest'], 'external-runtime.journal-invalid');
  requireValue(event.integrity.algorithm === 'sha256' && event.integrity.preimageFormat === JOURNAL_CONTENT_FORMAT && DIGEST_PATTERN.test(event.integrity.digest), 'external-runtime.journal-invalid');
  requireValue(event.integrity.digest === digestValue(eventPreimage(event)), 'external-runtime.journal-invalid');
}

async function readJournal(path) {
  const handle = await open(path, filesystemConstants.O_RDONLY | NOFOLLOW);
  let contents;
  try {
    const metadata = await handle.stat();
    requireValue(metadata.isFile(), 'external-runtime.journal-path-invalid');
    contents = await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
  const lines = contents.split('\n').filter(Boolean);
  requireValue(lines.length > 0, 'external-runtime.journal-invalid');
  const events = lines.map((line) => JSON.parse(line));
  requireValue(
    events.every((event, index) => lines[index] === JSON.stringify(canonicalize(event))),
    'external-runtime.journal-invalid',
  );
  events.forEach((event, index) => validateJournalEvent(event, events[index - 1], index));
  const first = events[0];
  requireValue(events.every((event) => event.challenge === first.challenge && event.ownershipLabel === first.ownershipLabel), 'external-runtime.journal-invalid');
  return new Journal(path, first.challenge, first.ownershipLabel, events);
}

function resourceRecord(resource) {
  requireExactRecord(resource, ['id', 'kind', 'ownershipLabel'], 'external-runtime.adapter-result-invalid');
  requireValue(typeof resource.id === 'string' && resource.id.length > 0 && RESOURCE_KINDS.includes(resource.kind) && typeof resource.ownershipLabel === 'string', 'external-runtime.adapter-result-invalid');
  return canonicalize(resource);
}

async function inventory(adapter, challenge, ownershipLabel) {
  const rows = await adapter.inventory({challenge, ownershipLabel});
  requireValue(Array.isArray(rows), 'external-runtime.adapter-result-invalid');
  const normalized = rows.map(resourceRecord);
  requireValue(normalized.every((resource) => resource.ownershipLabel === ownershipLabel), 'external-runtime.ownership-invalid');
  requireValue(new Set(normalized.map(({id}) => id)).size === normalized.length, 'external-runtime.adapter-result-invalid');
  return normalized;
}

function knownResources(events) {
  const resources = new Map();
  for (const event of events) {
    if (event.resource !== null && ['resource-create-intent', 'resource-created', 'resource-discovered'].includes(event.transition)) resources.set(event.resource.id, event.resource);
  }
  return [...resources.values()];
}

async function cleanOne(adapter, journal, resource) {
  let forced = false;
  await journal.append('resource-stop-intent', resource);
  try {
    const stopped = await adapter.stop(resource, {graceful: true});
    if (stopped !== true) {
      forced = true;
      await journal.append('resource-kill-intent', resource);
      await adapter.kill(resource);
      await journal.append('resource-killed', resource);
    } else await journal.append('resource-stopped', resource);
  } catch {
    forced = true;
    await journal.append('resource-kill-intent', resource);
    await adapter.kill(resource);
    await journal.append('resource-killed', resource);
  }
  await journal.append('resource-wait-intent', resource);
  await adapter.wait(resource);
  await journal.append('resource-waited', resource);
  await journal.append('resource-remove-intent', resource);
  await adapter.remove(resource);
  await journal.append(forced ? 'resource-force-removed' : 'resource-removed', resource);
}

async function cleanupOwned(adapter, journal) {
  await journal.append('cleanup-started');
  let current = await inventory(adapter, journal.challenge, journal.ownershipLabel);
  const known = knownResources(journal.events);
  const knownIds = new Set(known.map(({id}) => id));
  const currentIds = new Set(current.map(({id}) => id));
  const detached = known.filter(({id}) => !currentIds.has(id));
  const discovered = current.filter(({id}) => !knownIds.has(id));
  for (const resource of discovered) await journal.append('resource-discovered', resource);
  const all = new Map([...known, ...current].map((resource) => [resource.id, resource]));
  const failures = [];
  for (const resource of [...all.values()].reverse()) {
    try { await cleanOne(adapter, journal, resource); } catch { failures.push(resource); }
  }
  current = await inventory(adapter, journal.challenge, journal.ownershipLabel);
  const state = failures.length === 0 && current.length === 0 ? 'confirmed' : failures.length > 0 ? 'failed' : 'pending';
  await journal.append(`cleanup-${state}`);
  return {state, discovered, detached, remaining: current, resources: [...all.values()]};
}

function portableJournalProof(journal, resources) {
  const rows = resources.map((resource) => ({
    resourceIdDigest: digestValue({id: resource.id}),
    kind: resource.kind,
    ownershipLabelDigest: digestValue({ownershipLabel: resource.ownershipLabel}),
    finalState: 'removed',
  })).sort((left, right) => compareStrings(left.resourceIdDigest, right.resourceIdDigest));
  const eventCount = journal.events.length;
  const headDigest = journal.events.at(-1)?.integrity.digest;
  requireValue(DIGEST_PATTERN.test(headDigest) && journal.events.at(-1).transition === 'cleanup-confirmed', 'external-runtime.journal-invalid');
  return canonicalize({
    headDigest,
    eventCount,
    resourceSummary: {
      digest: digestValue({version: VERSION, challenge: journal.challenge, eventCount, resources: rows}),
      resources: rows,
    },
  });
}

function failureCode(error) {
  const code = error instanceof ExternalRuntimeError ? error.code : error?.code;
  if (EVIDENCE_FAILURE_CODES.has(code)) return EVIDENCE_FAILURE_CODES.get(code);
  return RUNNER_FAILURE_CODES.has(code) ? code : 'external-runtime.runner-failed';
}

function failureReport(code, cleanup, journal) {
  return canonicalize({
    version: VERSION,
    status: 'runner-failure',
    code,
    challengeDigest: digestValue({challenge: journal.challenge}),
    journalHeadDigest: journal.events.at(-1)?.integrity.digest ?? digestValue({events: []}),
    cleanup: {
      state: cleanup.state,
      remainingCount: cleanup.remaining.length,
      remainingKinds: [...new Set(cleanup.remaining.map(({kind}) => kind))].sort(),
    },
  });
}

async function runExternalRuntimeInternal(request) {
  requireExactRecord(request, [
    'plan', 'authority', 'expectedPlanDigest', 'expectedAuthorityDigest',
    'runtimeTrustPolicy', 'expectedRuntimeTrustPolicyDigest', 'privateKey',
    'adapter', 'journalDirectory', 'signal',
  ], 'external-runtime.input-invalid');
  const adapter = requireAdapter(request.adapter);
  canonicalAbsolutePath(request.journalDirectory, 'external-runtime.input-invalid');
  requireValue(request.signal === null || request.signal instanceof AbortSignal, 'external-runtime.input-invalid');
  const {plan, authority} = validatePlanAgainstAuthority(request.plan, request.authority, {
    expectedPlanDigest: request.expectedPlanDigest,
    expectedAuthorityDigest: request.expectedAuthorityDigest,
    expectedRuntimeTrustPolicyDigest: request.expectedRuntimeTrustPolicyDigest,
  });
  requireValue(authority.runtimeTrustPolicy.digest === request.expectedRuntimeTrustPolicyDigest, 'external-runtime.policy-anchor-mismatch');
  const signingAuthority = validateExternalRuntimeSigningAuthority({
    trustPolicy: request.runtimeTrustPolicy,
    expectedTrustPolicyDigest: request.expectedRuntimeTrustPolicyDigest,
    privateKey: request.privateKey,
  });
  requireValue(
    authority.runtimeTrustPolicy.id === signingAuthority.policy.id &&
    authority.runtimeTrustPolicy.generation === signingAuthority.policy.generation &&
    authority.runtimeTrustPolicy.digest === signingAuthority.policy.digest,
    'external-runtime.policy-anchor-mismatch',
  );
  await safeJournalDirectory(request.journalDirectory);
  const ownershipLabel = `pcw-external-runtime:${plan.challenge}`;
  const path = join(request.journalDirectory, journalName(plan.challenge));
  const handle = await open(
    path,
    filesystemConstants.O_WRONLY | filesystemConstants.O_APPEND | filesystemConstants.O_CREAT | filesystemConstants.O_EXCL | NOFOLLOW,
    0o600,
  ).catch((error) => {
    if (error?.code === 'EEXIST') throw new ExternalRuntimeError('external-runtime.challenge-collision');
    throw error;
  });
  await handle.close();
  await syncDirectory(request.journalDirectory);
  const journal = new Journal(path, plan.challenge, ownershipLabel);
  await journal.append('run-intent');
  let cleanup = {state: 'pending', remaining: [], resources: [], discovered: [], detached: []};
  let runError = null;
  let execution;
  let executionMode = null;
  const collision = await inventory(adapter, plan.challenge, ownershipLabel);
  if (collision.length > 0) {
    await journal.append('preflight-collision');
    return failureReport('external-runtime.ownership-collision', {
      state: 'pending', remaining: collision, resources: [], discovered: [], detached: [],
    }, journal);
  }
  try {
    await journal.append('preflight-confirmed');
    const resources = [];
    for (const [index, kind] of plan.cleanup.resourceKinds.entries()) {
      const requested = {id: `${plan.challenge}:${kind}:${index}`, kind, ownershipLabel};
      await journal.append('resource-create-intent', requested);
      const created = resourceRecord(await adapter.create(requested));
      requireValue(created.id === requested.id && created.kind === kind && created.ownershipLabel === ownershipLabel, 'external-runtime.ownership-invalid');
      resources.push(created);
      await journal.append('resource-created', created);
    }
    requireValue(request.signal?.aborted !== true, 'external-runtime.signal');
    await journal.append('execution-started');
    execution = await adapter.execute({plan, authority, resources, signal: request.signal});
    await journal.append('execution-finished');
    requireValue(isRecord(execution), 'external-runtime.adapter-result-invalid');
    if (Object.hasOwn(execution, 'sentinels')) {
      requireExactRecord(execution, ['evidenceArtifact', 'runtime', 'sentinels'], 'external-runtime.adapter-result-invalid');
      requireValue(Array.isArray(execution.sentinels), 'external-runtime.adapter-result-invalid');
      executionMode = 'summary';
    } else {
      requireExactRecord(execution, ['evidenceArtifact', 'runtime', 'candidate', 'checks'], 'external-runtime.adapter-result-invalid');
      requireValue(Array.isArray(execution.checks), 'external-runtime.adapter-result-invalid');
      executionMode = 'raw';
    }
    verifyEvidenceRunArtifact(execution.evidenceArtifact);
  } catch (error) {
    runError = asExternalRuntimeError(error, failureCode(error));
  }
  try {
    cleanup = await cleanupOwned(adapter, journal);
  } catch {
    cleanup = {state: 'failed', remaining: await inventory(adapter, plan.challenge, ownershipLabel).catch(() => []), resources: knownResources(journal.events), discovered: [], detached: []};
  }
  if (cleanup.state !== 'confirmed') return failureReport('external-runtime.cleanup-failed', cleanup, journal);
  if (cleanup.discovered.length > 0 && runError === null) runError = new ExternalRuntimeError('external-runtime.unjournaled-resource');
  if (cleanup.detached.length > 0 && runError === null) runError = new ExternalRuntimeError('external-runtime.detached-resource');
  if (runError === null && adapter.finalize !== undefined) {
    try {
      requireValue(typeof adapter.finalize === 'function', 'external-runtime.adapter-invalid');
      requireValue(await adapter.finalize({plan, authority}) === true, 'external-runtime.runtime-drift');
    } catch (error) {
      runError = asExternalRuntimeError(error, failureCode(error));
    }
  }
  if (runError !== null) {
    await journal.append('run-failed');
    return failureReport(runError.code, cleanup, journal);
  }
  try {
    const journalProof = portableJournalProof(journal, cleanup.resources);
    const observationInput = {
      runtime: execution.runtime,
      ownedResourceJournal: journalProof,
      cleanup: {state: 'confirmed', inventory: {count: 0, digest: zeroResidueDigest(plan.challenge)}},
    };
    const observation = executionMode === 'summary'
      ? buildExternalRuntimeObservationFromEvidence(authority, {
        ...observationInput,
        evidenceArtifact: execution.evidenceArtifact,
        sentinels: execution.sentinels,
      })
      : buildExternalRuntimeObservation(authority, {
        ...observationInput,
        candidate: execution.candidate,
        checks: execution.checks,
      });
    const evidenceRecords = evidenceRecordsFromArtifact(execution.evidenceArtifact);
    const subject = externalRuntimeSubject({
      authority,
      observation,
      evidenceArtifactDigest: execution.evidenceArtifact.integrity.digest,
      evidenceRecordSetDigest: evidenceRecordSetDigest(evidenceRecords),
    });
    const attestation = createExternalRuntimeAttestation({
      version: VERSION,
      subject,
      trustPolicy: request.runtimeTrustPolicy,
      expectedTrustPolicyDigest: request.expectedRuntimeTrustPolicyDigest,
      privateKey: request.privateKey,
    });
    const envelope = buildExternalRuntimeEnvelope({evidenceArtifact: execution.evidenceArtifact, observation, attestation});
    await journal.append('run-completed');
    return canonicalize({version: VERSION, status: 'completed', envelope});
  } catch (error) {
    await journal.append('run-failed');
    return failureReport(failureCode(error), cleanup, journal);
  }
}

async function recoverExternalRuntimeRunsInternal(request) {
  requireExactRecord(request, ['journalDirectory', 'adapter'], 'external-runtime.input-invalid');
  canonicalAbsolutePath(request.journalDirectory, 'external-runtime.input-invalid');
  const adapter = requireAdapter(request.adapter);
  await safeJournalDirectory(request.journalDirectory);
  const entries = await readdir(request.journalDirectory, {withFileTypes: true});
  const names = entries.filter(({name}) => /^[0-9a-f]{64}\.ndjson$/u.test(name)).map(({name}) => name).sort();
  const reports = [];
  for (const name of names) {
    const entry = entries.find((candidate) => candidate.name === name);
    requireValue(entry.isFile() && !entry.isSymbolicLink(), 'external-runtime.journal-path-invalid');
    const journalPath = join(request.journalDirectory, name);
    const metadata = await lstat(journalPath);
    requireValue(metadata.isFile() && !metadata.isSymbolicLink(), 'external-runtime.journal-path-invalid');
    requireValue(await realpath(journalPath) === journalPath, 'external-runtime.journal-path-invalid');
    const journal = await readJournal(journalPath);
    requireValue(name === journalName(journal.challenge), 'external-runtime.journal-invalid');
    const lastTransition = journal.events.at(-1).transition;
    if (
      ['preflight-collision', 'run-completed', 'recovery-completed'].includes(lastTransition) ||
      (lastTransition === 'run-failed' && journal.events.some(({transition}) => transition === 'cleanup-confirmed'))
    ) continue;
    const cleanup = await cleanupOwned(adapter, journal);
    if (cleanup.state === 'confirmed') await journal.append('recovery-completed');
    reports.push(failureReport('external-runtime.recovery-required', cleanup, journal));
  }
  return canonicalize({version: VERSION, recovered: reports});
}

export async function runExternalRuntime(request) {
  try {
    return await runExternalRuntimeInternal(request);
  } catch (error) {
    throw asExternalRuntimeError(error, 'external-runtime.supervisor-failed');
  }
}

export async function recoverExternalRuntimeRuns(request) {
  try {
    return await recoverExternalRuntimeRunsInternal(request);
  } catch (error) {
    throw asExternalRuntimeError(error, 'external-runtime.recovery-failed');
  }
}
