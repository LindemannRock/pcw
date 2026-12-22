/** @copyright Copyright (c) 2026 LindemannRock */
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {verifyRunHistory} from '@proof-carrying-workflows/orchestrator/verification';
import {digestBytes, digestRecord} from './digests.mjs';
import {
  claimIdentityKey,
  runIdentityKey,
  validateClaim,
  validateImportedRun,
  validateLedgerEvent,
  validateStoreManifest,
  validateTransition,
} from './contracts.mjs';
import {SuiteStoreError} from './errors.mjs';

function requireObject(reference, objectBytesByDigest) {
  const bytes = objectBytesByDigest.get(reference.digest);
  if (!Buffer.isBuffer(bytes) || bytes.length !== reference.size || digestBytes(bytes) !== reference.digest) {
    throw new SuiteStoreError('store.object-invalid', 4);
  }
  return bytes;
}

function parseCanonical(reference, objectBytesByDigest, validator) {
  const bytes = requireObject(reference, objectBytesByDigest);
  let value;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new SuiteStoreError('store.object-json-invalid', 4);
  }
  let normalized;
  try {
    normalized = validator(value);
  } catch {
    throw new SuiteStoreError('store.object-contract-invalid', 4);
  }
  if (stableStringify(normalized) !== bytes.toString('utf8')) throw new SuiteStoreError('store.object-noncanonical', 4);
  return normalized;
}

function verifyImportedV1Run(run, objectBytesByDigest) {
  const events = [];
  for (let index = 0; index < run.events.length; index += 1) {
    const reference = run.events[index];
    if (reference.sequence !== index || !reference.sourceName.startsWith(`${String(index).padStart(6, '0')}-`)) {
      throw new SuiteStoreError('import.event-order-invalid', 4);
    }
    const bytes = requireObject(reference, objectBytesByDigest);
    let event;
    try {
      event = JSON.parse(bytes.toString('utf8'));
    } catch {
      throw new SuiteStoreError('import.event-invalid', 4);
    }
    if (stableStringify(event) !== bytes.toString('utf8') || digestRecord(event) !== reference.digest) {
      throw new SuiteStoreError('import.event-noncanonical', 4);
    }
    events.push(event);
  }
  const sourceObjects = new Map();
  for (const reference of run.objects) sourceObjects.set(reference.digest, requireObject(reference, objectBytesByDigest));
  let summary;
  try {
    summary = verifyRunHistory(events, sourceObjects);
  } catch {
    throw new SuiteStoreError('import.source-run-invalid', 4);
  }
  if (
    summary.runId !== run.runId ||
    summary.headEventDigest !== run.headDigest ||
    summary.baselineSnapshot !== run.snapshot
  ) throw new SuiteStoreError('import.mapping-invalid', 4);
  return summary;
}

function knownSnapshotPosition(transitions, snapshot) {
  if (transitions.length === 0) return -1;
  if (transitions[0].baselineSnapshot === snapshot) return 0;
  const index = transitions.findIndex((transition) => transition.resultSnapshot === snapshot);
  return index === -1 ? -1 : index + 1;
}

export function verifySuiteLedger(manifestValue, events, objectBytesByDigest) {
  if (!Array.isArray(events) || !(objectBytesByDigest instanceof Map)) throw new SuiteStoreError('store.verification-input', 4);
  const manifest = validateStoreManifest(manifestValue);
  const targetHeads = new Map();
  const claimHeads = new Map();
  const runHeads = new Map();
  const targetTransitions = new Map();
  const importedRuns = [];
  let previousEventDigest = null;

  for (let sequence = 0; sequence < events.length; sequence += 1) {
    let event;
    try {
      event = validateLedgerEvent(events[sequence]);
    } catch {
      throw new SuiteStoreError('store.ledger-event-invalid', 4);
    }
    if (event.sequence !== sequence || event.previousEventDigest !== previousEventDigest) {
      throw new SuiteStoreError('store.ledger-chain-invalid', 4);
    }
    previousEventDigest = digestRecord(event);

    if (event.type === 'transition-registered') {
      const transition = parseCanonical(event.payload.transition, objectBytesByDigest, validateTransition);
      const prior = targetHeads.get(transition.targetId);
      if (prior !== undefined && transition.capture.repositoryState.baselineSnapshot !== prior.snapshot) {
        throw new SuiteStoreError('store.target-transition-disconnected', 4);
      }
      const transitionDigest = event.payload.transition.digest;
      const next = Object.freeze({
        targetId: transition.targetId,
        snapshot: transition.capture.repositoryState.resultSnapshot,
        transitionDigest,
      });
      targetHeads.set(transition.targetId, next);
      const history = targetTransitions.get(transition.targetId) ?? [];
      history.push(Object.freeze({
        baselineSnapshot: transition.capture.repositoryState.baselineSnapshot,
        resultSnapshot: transition.capture.repositoryState.resultSnapshot,
        changes: transition.capture.changeSet.changes,
        transitionDigest,
      }));
      targetTransitions.set(transition.targetId, history);
      continue;
    }

    if (event.type === 'run-imported') {
      const run = parseCanonical(event.payload.run, objectBytesByDigest, validateImportedRun);
      const target = targetHeads.get(run.targetId);
      if (target === undefined) throw new SuiteStoreError('store.run-target-missing', 4);
      const known = targetTransitions.get(run.targetId).some((transition) =>
        transition.baselineSnapshot === run.snapshot || transition.resultSnapshot === run.snapshot);
      if (!known) throw new SuiteStoreError('store.run-snapshot-unknown', 4);
      const sourceSummary = verifyImportedV1Run(run, objectBytesByDigest);
      importedRuns.push(run);
      const key = runIdentityKey(run);
      const prior = runHeads.get(key);
      if (prior !== undefined) {
        const nextEventDigests = run.events.map(({digest}) => digest);
        if (
          run.snapshot !== prior.snapshot ||
          nextEventDigests.length <= prior.eventDigests.length ||
          prior.eventDigests.some((digest, index) => nextEventDigests[index] !== digest)
        ) throw new SuiteStoreError('store.run-import-conflict', 4);
      }
      runHeads.set(key, Object.freeze({
        runId: run.runId,
        targetId: run.targetId,
        snapshot: run.snapshot,
        headDigest: run.headDigest,
        runDigest: event.payload.run.digest,
        state: sourceSummary.state,
        eventDigests: Object.freeze(run.events.map(({digest}) => digest)),
      }));
      continue;
    }

    const claim = parseCanonical(event.payload.claim, objectBytesByDigest, validateClaim);
    const target = targetHeads.get(claim.subject.targetId);
    if (target === undefined) throw new SuiteStoreError('store.claim-target-missing', 4);
    const known = targetTransitions.get(claim.subject.targetId).some((transition) =>
      transition.baselineSnapshot === claim.subject.snapshot || transition.resultSnapshot === claim.subject.snapshot);
    if (!known) throw new SuiteStoreError('store.claim-snapshot-unknown', 4);
    if (claim.basis.supportingRun !== null) {
      const run = runHeads.get(runIdentityKey(claim.basis.supportingRun));
      if (
        run === undefined || run.headDigest !== claim.basis.supportingRun.headDigest ||
        run.targetId !== claim.subject.targetId || run.snapshot !== claim.subject.snapshot ||
        run.state !== 'validated'
      ) throw new SuiteStoreError('store.claim-run-invalid', 4);
    }
    const key = claimIdentityKey({targetId: claim.subject.targetId, workflowId: claim.workflowId, claimId: claim.claimId});
    const prior = claimHeads.get(key);
    if ((prior === undefined && claim.previousClaimDigest !== null) ||
      (prior !== undefined && claim.previousClaimDigest !== prior.claimDigest)) {
      throw new SuiteStoreError('store.claim-chain-invalid', 4);
    }
    if (prior !== undefined) {
      const transitions = targetTransitions.get(claim.subject.targetId);
      const priorPosition = knownSnapshotPosition(transitions, prior.claim.subject.snapshot);
      const nextPosition = knownSnapshotPosition(transitions, claim.subject.snapshot);
      if (priorPosition < 0 || nextPosition < priorPosition) throw new SuiteStoreError('store.claim-snapshot-regression', 4);
    }
    claimHeads.set(key, Object.freeze({
      targetId: claim.subject.targetId,
      workflowId: claim.workflowId,
      claimId: claim.claimId,
      claimDigest: event.payload.claim.digest,
      claim,
    }));
  }

  const referenced = new Set();
  for (const event of events) {
    for (const reference of Object.values(event.payload)) referenced.add(reference.digest);
  }
  for (const run of importedRuns) {
    for (const reference of [...run.events, ...run.objects]) referenced.add(reference.digest);
  }
  for (const digest of objectBytesByDigest.keys()) {
    if (!referenced.has(digest)) throw new SuiteStoreError('store.object-unreferenced', 4);
  }

  return Object.freeze({
    manifest,
    eventCount: events.length,
    ledgerHeadDigest: previousEventDigest,
    targetHeads,
    claimHeads,
    runHeads,
    targetTransitions,
  });
}
