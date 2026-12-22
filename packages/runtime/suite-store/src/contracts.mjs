/** @copyright Copyright (c) 2026 LindemannRock */
import {
  canonicalize,
  compareStrings,
  getPathError,
  getPatternError,
} from '@proof-carrying-workflows/kernel';
import {
  CHECKPOINT_FORMAT,
  CLAIM_FORMAT,
  DIGEST_PATTERN,
  EVENT_FORMAT,
  EVENT_TYPES,
  EXPECTATION_SET_FORMAT,
  ID_PATTERN,
  IMPORT_AUTHORITY_FORMAT,
  IMPORTED_RUN_FORMAT,
  SNAPSHOT_PATTERN,
  STORE_FORMAT,
  TRANSITION_FORMAT,
  VERSION,
} from './constants.mjs';
import {digestRecord} from './digests.mjs';
import {SuiteStoreError} from './errors.mjs';

function exactRecord(value, keys, code) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new SuiteStoreError(code);
  const actual = Object.keys(value).sort(compareStrings);
  const expected = [...keys].sort(compareStrings);
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new SuiteStoreError(code);
  }
}

function exactFormat(value, format, code) {
  if (value.format !== format || value.version !== VERSION) throw new SuiteStoreError(code);
}

function id(value, code) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) throw new SuiteStoreError(code);
}

function snapshot(value, code) {
  if (typeof value !== 'string' || !SNAPSHOT_PATTERN.test(value)) throw new SuiteStoreError(code);
}

function digest(value, code) {
  if (typeof value !== 'string' || !DIGEST_PATTERN.test(value)) throw new SuiteStoreError(code);
}

function nonnegativeInteger(value, code) {
  if (!Number.isSafeInteger(value) || value < 0) throw new SuiteStoreError(code);
}

function sortedUnique(values, key, code) {
  const keys = values.map(key);
  const sorted = [...keys].sort(compareStrings);
  if (keys.some((value, index) => value !== sorted[index]) || new Set(keys).size !== keys.length) {
    throw new SuiteStoreError(code);
  }
}

function reference(value, code) {
  exactRecord(value, ['digest', 'size'], code);
  referenceFields(value, code);
}

function referenceFields(value, code) {
  digest(value.digest, code);
  nonnegativeInteger(value.size, code);
}

export function validateTargetSnapshot(value, code = 'contract.target-snapshot') {
  exactRecord(value, ['targetId', 'snapshot'], code);
  id(value.targetId, code);
  snapshot(value.snapshot, code);
  return canonicalize(value);
}

export function validateTypedSelector(value, code = 'contract.selector') {
  exactRecord(value, ['kind', 'value'], code);
  if (!['path', 'glob'].includes(value.kind)) throw new SuiteStoreError(code);
  const problem = value.kind === 'path' ? getPathError(value.value) : getPatternError(value.value);
  if (problem !== null) throw new SuiteStoreError(code);
  return canonicalize(value);
}

function validateSelectors(values, code) {
  if (!Array.isArray(values) || values.length === 0) throw new SuiteStoreError(code);
  const normalized = values.map((value) => validateTypedSelector(value, code));
  sortedUnique(normalized, (value) => `${value.kind}\u0000${value.value}`, code);
  return normalized;
}

export function validateDependency(value, code = 'contract.dependency') {
  exactRecord(value, ['targetId', 'sourceSnapshot', 'selectors'], code);
  id(value.targetId, code);
  snapshot(value.sourceSnapshot, code);
  validateSelectors(value.selectors, code);
  return canonicalize(value);
}

function validateGitCapture(capture, code) {
  exactRecord(capture, ['version', 'provider', 'captureMode', 'repositoryState', 'changeSet', 'provenance'], code);
  if (capture.version !== '1' || capture.provider !== 'git' || capture.captureMode !== 'committed-revisions') {
    throw new SuiteStoreError(code);
  }
  exactRecord(capture.repositoryState, ['version', 'baselineSnapshot', 'resultSnapshot'], code);
  exactRecord(capture.changeSet, ['version', 'baselineSnapshot', 'resultSnapshot', 'changes', 'evidence'], code);
  exactRecord(capture.provenance, ['version', 'provider', 'objectFormat', 'baseline', 'result'], code);
  if (capture.repositoryState.version !== '1' || capture.changeSet.version !== '1' || capture.provenance.version !== '1') throw new SuiteStoreError(code);
  if (capture.provenance.provider !== 'git' || !['sha1', 'sha256'].includes(capture.provenance.objectFormat)) throw new SuiteStoreError(code);
  snapshot(capture.repositoryState.baselineSnapshot, code);
  snapshot(capture.repositoryState.resultSnapshot, code);
  if (
    capture.changeSet.baselineSnapshot !== capture.repositoryState.baselineSnapshot ||
    capture.changeSet.resultSnapshot !== capture.repositoryState.resultSnapshot ||
    !Array.isArray(capture.changeSet.changes) ||
    !Array.isArray(capture.changeSet.evidence) || capture.changeSet.evidence.length !== 0
  ) throw new SuiteStoreError(code);
  const paths = [];
  for (const change of capture.changeSet.changes) {
    exactRecord(change, ['action', 'path'], code);
    if (!['add', 'modify', 'delete'].includes(change.action) || getPathError(change.path) !== null) throw new SuiteStoreError(code);
    paths.push(`${change.path}\u0000${change.action}`);
  }
  const sortedPaths = [...paths].sort(compareStrings);
  if (paths.some((value, index) => value !== sortedPaths[index]) || new Set(paths.map((value) => value.split('\u0000')[0])).size !== paths.length) {
    throw new SuiteStoreError(code);
  }
  const objectLength = capture.provenance.objectFormat === 'sha1' ? 40 : 64;
  for (const endpoint of ['baseline', 'result']) {
    exactRecord(capture.provenance[endpoint], ['commitObjectId', 'treeObjectId'], code);
    for (const objectId of Object.values(capture.provenance[endpoint])) {
      if (typeof objectId !== 'string' || !new RegExp(`^[0-9a-f]{${objectLength}}$`, 'u').test(objectId)) throw new SuiteStoreError(code);
    }
  }
  const prefix = `git-tree:${capture.provenance.objectFormat}:`;
  if (
    capture.repositoryState.baselineSnapshot !== `${prefix}${capture.provenance.baseline.treeObjectId}` ||
    capture.repositoryState.resultSnapshot !== `${prefix}${capture.provenance.result.treeObjectId}` ||
    (capture.repositoryState.baselineSnapshot === capture.repositoryState.resultSnapshot) !== (capture.changeSet.changes.length === 0)
  ) throw new SuiteStoreError(code);
  return canonicalize(capture);
}

export function validateTransition(value) {
  const code = 'contract.transition';
  exactRecord(value, ['format', 'version', 'targetId', 'capture'], code);
  exactFormat(value, TRANSITION_FORMAT, code);
  id(value.targetId, code);
  validateGitCapture(value.capture, code);
  return canonicalize(value);
}

export function computeTransitionDigest(value) {
  return digestRecord(validateTransition(value));
}

export function validateClaim(value) {
  const code = 'contract.claim';
  exactRecord(value, [
    'format',
    'version',
    'claimId',
    'workflowId',
    'subject',
    'state',
    'basis',
    'dependencies',
    'previousClaimDigest',
  ], code);
  exactFormat(value, CLAIM_FORMAT, code);
  id(value.claimId, code);
  id(value.workflowId, code);
  validateTargetSnapshot(value.subject, code);
  if (value.state !== 'current') throw new SuiteStoreError(code);
  exactRecord(value.basis, ['authorityDigest', 'recordInputs', 'evidence', 'supportingRun'], code);
  digest(value.basis.authorityDigest, code);
  for (const field of ['recordInputs', 'evidence']) {
    if (!Array.isArray(value.basis[field])) throw new SuiteStoreError(code);
    for (const entry of value.basis[field]) {
      exactRecord(entry, ['id', 'digest'], code);
      id(entry.id, code);
      digest(entry.digest, code);
    }
    sortedUnique(value.basis[field], (entry) => entry.id, code);
  }
  if (value.basis.supportingRun !== null) {
    exactRecord(value.basis.supportingRun, ['targetId', 'runId', 'headDigest'], code);
    id(value.basis.supportingRun.targetId, code);
    id(value.basis.supportingRun.runId, code);
    digest(value.basis.supportingRun.headDigest, code);
    if (value.basis.supportingRun.targetId !== value.subject.targetId) throw new SuiteStoreError(code);
  }
  if (!Array.isArray(value.dependencies) || value.dependencies.length === 0) throw new SuiteStoreError(code);
  value.dependencies.forEach((dependency) => validateDependency(dependency, code));
  sortedUnique(value.dependencies, (dependency) => `${dependency.targetId}\u0000${dependency.sourceSnapshot}`, code);
  if (!value.dependencies.some((dependency) =>
    dependency.targetId === value.subject.targetId && dependency.sourceSnapshot === value.subject.snapshot)) {
    throw new SuiteStoreError(code);
  }
  if (value.previousClaimDigest !== null) digest(value.previousClaimDigest, code);
  return canonicalize(value);
}

export function claimIdentityKey({targetId, workflowId, claimId}) {
  id(targetId, 'contract.claim-identity');
  id(workflowId, 'contract.claim-identity');
  id(claimId, 'contract.claim-identity');
  return `${targetId}\u0000${workflowId}\u0000${claimId}`;
}

export function runIdentityKey({targetId, runId}) {
  id(targetId, 'contract.run-identity');
  id(runId, 'contract.run-identity');
  return `${targetId}\u0000${runId}`;
}

export function computeClaimDigest(value) {
  return digestRecord(validateClaim(value));
}

export function validateExpectationSet(value) {
  const code = 'contract.expectation-set';
  exactRecord(value, ['format', 'version', 'expectationSetId', 'checkpointDigest', 'expectations'], code);
  exactFormat(value, EXPECTATION_SET_FORMAT, code);
  id(value.expectationSetId, code);
  digest(value.checkpointDigest, code);
  if (!Array.isArray(value.expectations) || value.expectations.length === 0) throw new SuiteStoreError(code);
  for (const expectation of value.expectations) {
    exactRecord(expectation, ['targetId', 'workflowId', 'claimId'], code);
    id(expectation.targetId, code);
    id(expectation.workflowId, code);
    id(expectation.claimId, code);
  }
  sortedUnique(value.expectations, claimIdentityKey, code);
  return canonicalize(value);
}

export function validateImportAuthority(value) {
  const code = 'contract.import-authority';
  exactRecord(value, ['format', 'version', 'id', 'targetId', 'sourceRunId', 'sourceHeadDigest', 'targetSnapshot'], code);
  exactFormat(value, IMPORT_AUTHORITY_FORMAT, code);
  id(value.id, code);
  id(value.targetId, code);
  id(value.sourceRunId, code);
  digest(value.sourceHeadDigest, code);
  snapshot(value.targetSnapshot, code);
  return canonicalize(value);
}

export function computeImportAuthorityDigest(value) {
  return digestRecord(validateImportAuthority(value));
}

export function validateImportedRun(value) {
  const code = 'contract.imported-run';
  exactRecord(value, ['format', 'version', 'runId', 'targetId', 'snapshot', 'headDigest', 'mappingAuthority', 'events', 'objects'], code);
  exactFormat(value, IMPORTED_RUN_FORMAT, code);
  id(value.runId, code);
  id(value.targetId, code);
  snapshot(value.snapshot, code);
  digest(value.headDigest, code);
  validateImportAuthority(value.mappingAuthority);
  if (
    value.mappingAuthority.targetId !== value.targetId ||
    value.mappingAuthority.sourceRunId !== value.runId ||
    value.mappingAuthority.sourceHeadDigest !== value.headDigest ||
    value.mappingAuthority.targetSnapshot !== value.snapshot
  ) throw new SuiteStoreError(code);
  for (const field of ['events', 'objects']) {
    if (!Array.isArray(value[field])) throw new SuiteStoreError(code);
    for (const item of value[field]) {
      exactRecord(item, field === 'events' ? ['sequence', 'sourceName', 'digest', 'size'] : ['digest', 'size'], code);
      if (field === 'events') {
        nonnegativeInteger(item.sequence, code);
        if (typeof item.sourceName !== 'string' || !/^\d{6}-[0-9a-f]{64}\.json$/u.test(item.sourceName)) throw new SuiteStoreError(code);
      }
      referenceFields(item, code);
    }
    sortedUnique(value[field], (item) => field === 'events' ? String(item.sequence).padStart(12, '0') : item.digest, code);
  }
  if (value.events.length === 0 || value.events.at(-1).digest !== value.headDigest) throw new SuiteStoreError(code);
  return canonicalize(value);
}

export function computeImportedRunDigest(value) {
  return digestRecord(validateImportedRun(value));
}

export function validateStoreManifest(value) {
  const code = 'contract.store-manifest';
  exactRecord(value, ['format', 'version', 'storeId', 'objectAlgorithm', 'ledger'], code);
  exactFormat(value, STORE_FORMAT, code);
  id(value.storeId, code);
  if (value.objectAlgorithm !== 'sha256' || value.ledger !== 'canonical-single-chain') throw new SuiteStoreError(code);
  return canonicalize(value);
}

export function createStoreManifest(storeId) {
  return Object.freeze(validateStoreManifest({
    format: STORE_FORMAT,
    version: VERSION,
    storeId,
    objectAlgorithm: 'sha256',
    ledger: 'canonical-single-chain',
  }));
}

export function validateLedgerEvent(value) {
  const code = 'contract.ledger-event';
  exactRecord(value, ['format', 'version', 'sequence', 'previousEventDigest', 'type', 'payload'], code);
  exactFormat(value, EVENT_FORMAT, code);
  nonnegativeInteger(value.sequence, code);
  if (value.previousEventDigest !== null) digest(value.previousEventDigest, code);
  if (!EVENT_TYPES.includes(value.type)) throw new SuiteStoreError(code);
  const field = value.type === 'transition-registered' ? 'transition' : value.type === 'claim-registered' ? 'claim' : 'run';
  exactRecord(value.payload, [field], code);
  reference(value.payload[field], code);
  return canonicalize(value);
}

export function computeLedgerEventDigest(value) {
  return digestRecord(validateLedgerEvent(value));
}

export function validateCheckpoint(value) {
  const code = 'contract.checkpoint';
  exactRecord(value, ['format', 'version', 'storeDigest', 'ledger', 'targetHeads', 'claimHeads', 'runHeads'], code);
  exactFormat(value, CHECKPOINT_FORMAT, code);
  digest(value.storeDigest, code);
  exactRecord(value.ledger, ['eventCount', 'headDigest'], code);
  nonnegativeInteger(value.ledger.eventCount, code);
  if (value.ledger.headDigest !== null) digest(value.ledger.headDigest, code);
  if ((value.ledger.eventCount === 0) !== (value.ledger.headDigest === null)) throw new SuiteStoreError(code);
  const definitions = [
    ['targetHeads', ['targetId', 'snapshot', 'transitionDigest'], (item) => item.targetId],
    ['claimHeads', ['targetId', 'workflowId', 'claimId', 'claimDigest'], (item) => `${item.targetId}\u0000${item.workflowId}\u0000${item.claimId}`],
    ['runHeads', ['targetId', 'runId', 'runDigest'], (item) => `${item.targetId}\u0000${item.runId}`],
  ];
  for (const [field, keys, sortKey] of definitions) {
    if (!Array.isArray(value[field])) throw new SuiteStoreError(code);
    for (const item of value[field]) {
      exactRecord(item, keys, code);
      for (const key of keys.filter((key) => key.endsWith('Id'))) id(item[key], code);
      for (const [key, entry] of Object.entries(item)) {
        if (key.endsWith('Digest')) digest(entry, code);
        if (key === 'snapshot') snapshot(entry, code);
      }
    }
    sortedUnique(value[field], sortKey, code);
  }
  return canonicalize(value);
}

export function computeCheckpointDigest(value) {
  return digestRecord(validateCheckpoint(value));
}

export function verifyExpectedCheckpoint(value, expectedDigest) {
  digest(expectedDigest, 'checkpoint.expected-digest');
  const checkpoint = validateCheckpoint(value);
  const actualDigest = computeCheckpointDigest(checkpoint);
  if (actualDigest !== expectedDigest) throw new SuiteStoreError('checkpoint.digest-mismatch', 4);
  return Object.freeze({checkpoint, digest: actualDigest, matched: true});
}
