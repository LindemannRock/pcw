/** @copyright Copyright (c) 2026 LindemannRock */
import {compareStrings, matchesPathSelector} from '@lindemannrock/pcw-kernel';
import {CHECKPOINT_FORMAT, VERSION} from './constants.mjs';
import {
  claimIdentityKey,
  computeCheckpointDigest,
  runIdentityKey,
  validateExpectationSet,
  validateStoreManifest,
} from './contracts.mjs';
import {digestRecord} from './digests.mjs';
import {SuiteStoreError} from './errors.mjs';

function changesBetween(transitions, sourceSnapshot, resultSnapshot) {
  if (sourceSnapshot === resultSnapshot) return [];
  const outgoing = new Map();
  for (const transition of transitions ?? []) {
    const entries = outgoing.get(transition.baselineSnapshot) ?? [];
    entries.push(transition);
    outgoing.set(transition.baselineSnapshot, entries);
  }
  const paths = [];
  function visit(snapshot, changes, visited) {
    if (paths.length > 1) return;
    for (const transition of outgoing.get(snapshot) ?? []) {
      if (visited.has(transition.resultSnapshot)) continue;
      const nextChanges = [...changes, ...transition.changes];
      if (transition.resultSnapshot === resultSnapshot) {
        paths.push(nextChanges);
      } else {
        visit(transition.resultSnapshot, nextChanges, new Set([...visited, transition.resultSnapshot]));
      }
    }
  }
  visit(sourceSnapshot, [], new Set([sourceSnapshot]));
  return paths.length === 1 ? paths[0] : null;
}

function evaluateClaim(claimHead, state) {
  const claim = claimHead.claim;
  let stale = false;
  const unresolved = new Set();
  const invalidations = [];
  const subjectHead = state.targetHeads.get(claim.subject.targetId);
  if (subjectHead === undefined) {
    unresolved.add(claim.subject.targetId);
  } else if (subjectHead.snapshot !== claim.subject.snapshot) {
    const path = changesBetween(state.targetTransitions.get(claim.subject.targetId), claim.subject.snapshot, subjectHead.snapshot);
    if (path === null) unresolved.add(claim.subject.targetId);
  }
  if (claim.basis.supportingRun !== null) {
    const currentRun = state.runHeads.get(runIdentityKey(claim.basis.supportingRun));
    if (currentRun === undefined) unresolved.add(claim.basis.supportingRun.targetId);
    else if (currentRun.headDigest !== claim.basis.supportingRun.headDigest) stale = true;
  }

  for (const dependency of claim.dependencies) {
    const target = state.targetHeads.get(dependency.targetId);
    if (target === undefined) {
      unresolved.add(dependency.targetId);
      continue;
    }
    if (target.snapshot === dependency.sourceSnapshot) continue;
    const changes = changesBetween(state.targetTransitions.get(dependency.targetId), dependency.sourceSnapshot, target.snapshot);
    if (changes === null) {
      unresolved.add(dependency.targetId);
      continue;
    }
    for (const change of changes) {
      if (!dependency.selectors.some((selector) => matchesPathSelector(selector, change.path))) continue;
      invalidations.push({
        targetId: dependency.targetId,
        relationship: dependency.targetId === claim.subject.targetId ? 'self' : 'cross-target',
        sourceSnapshot: dependency.sourceSnapshot,
        resultSnapshot: target.snapshot,
        action: change.action,
        path: change.path,
      });
    }
  }
  invalidations.sort((left, right) =>
    compareStrings(left.targetId, right.targetId) ||
    compareStrings(left.path, right.path) ||
    compareStrings(left.action, right.action));
  const status = invalidations.length > 0 ? 'invalidated' : unresolved.size ? 'indeterminate' : stale ? 'stale' : 'current';
  // A known change takes precedence, but resolving it may still leave gaps.
  const blockers = [...unresolved].sort(compareStrings).map(targetId => ({targetId, reason: 'indeterminate'}));
  if (stale) blockers.push({targetId: claim.basis.supportingRun.targetId, reason: 'stale'});
  return {status, invalidations, ...(blockers.length && {blockers})};
}

export function evaluateExpectationSet(expectationSetValue, verifiedState) {
  const expectationSet = validateExpectationSet(expectationSetValue);
  if (
    verifiedState === null || typeof verifiedState !== 'object' ||
    !(verifiedState.targetHeads instanceof Map) || !(verifiedState.claimHeads instanceof Map) ||
    !(verifiedState.runHeads instanceof Map) || !(verifiedState.targetTransitions instanceof Map)
  ) throw new SuiteStoreError('evaluation.state-invalid');
  const stateCheckpoint = buildSuiteCheckpoint(verifiedState);
  if (stateCheckpoint.digest !== expectationSet.checkpointDigest) {
    throw new SuiteStoreError('evaluation.checkpoint-mismatch', 4);
  }
  const results = expectationSet.expectations.map((expectation) => {
    const head = verifiedState.claimHeads.get(claimIdentityKey(expectation));
    if (head === undefined) {
      return Object.freeze({...expectation, status: 'missing', claimDigest: null, invalidations: []});
    }
    const evaluated = evaluateClaim(head, verifiedState);
    return Object.freeze({...expectation, ...evaluated, claimDigest: head.claimDigest});
  });
  const counts = Object.fromEntries(['current', 'stale', 'invalidated', 'indeterminate', 'missing'].map((status) => [
    status,
    results.filter((entry) => entry.status === status).length,
  ]));
  return Object.freeze({
    format: 'proof-carrying-workflows.suite-expectation-status',
    version: VERSION,
    expectationSetId: expectationSet.expectationSetId,
    expectationSetDigest: digestRecord(expectationSet),
    checkpointDigest: expectationSet.checkpointDigest,
    status: results.every((entry) => entry.status === 'current') ? 'current' : 'not-current',
    counts,
    results,
  });
}

export function buildSuiteCheckpoint(verifiedState) {
  if (verifiedState === null || typeof verifiedState !== 'object') throw new SuiteStoreError('checkpoint.state-invalid');
  const manifest = validateStoreManifest(verifiedState.manifest);
  const checkpoint = {
    format: CHECKPOINT_FORMAT,
    version: VERSION,
    storeDigest: digestRecord(manifest),
    ledger: {
      eventCount: verifiedState.eventCount,
      headDigest: verifiedState.ledgerHeadDigest,
    },
    targetHeads: [...verifiedState.targetHeads.values()]
      .map(({targetId, snapshot, transitionDigest}) => ({targetId, snapshot, transitionDigest}))
      .sort((left, right) => compareStrings(left.targetId, right.targetId)),
    claimHeads: [...verifiedState.claimHeads.values()]
      .map(({targetId, workflowId, claimId, claimDigest}) => ({targetId, workflowId, claimId, claimDigest}))
      .sort((left, right) => compareStrings(claimIdentityKey(left), claimIdentityKey(right))),
    runHeads: [...verifiedState.runHeads.values()]
      .map(({targetId, runId, runDigest}) => ({targetId, runId, runDigest}))
      .sort((left, right) => compareStrings(runIdentityKey(left), runIdentityKey(right))),
  };
  return Object.freeze({checkpoint, digest: computeCheckpointDigest(checkpoint)});
}
