/** @copyright Copyright (c) 2026 LindemannRock */
import {CLAIM_FORMAT, ID_PATTERN, VERSION} from './constants.mjs';
import {claimIdentityKey, runIdentityKey, validateClaim, validateDependency, validateImportAuthority} from './contracts.mjs';
import {digestBytes, digestRecord} from './digests.mjs';
import {SuiteStoreError} from './errors.mjs';
import {buildSuiteCheckpoint} from './evaluation.mjs';
import {prepareRunImport} from './import-v1.mjs';
import {readSafeRegularFile} from './safe-read.mjs';
import {readSuiteStore} from './store-read.mjs';
import {appendSuiteRecord} from './write-operation.mjs';

async function approvedInput(path, approved) {
  const bytes = await readSafeRegularFile(path, 'review.file-unsafe', 8 * 1024 * 1024);
  if (digestBytes(bytes) !== approved) throw new SuiteStoreError('review.digest-mismatch', 3);
  try {
    const text = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
    const value = JSON.parse(text);
    // Remove only whitespace outside strings. Reject duplicate keys and alternate escapes.
    const compact = text.replace(/"(?:[^"\\]|\\.)*"|[ \t\r\n]+/gu, token => token.startsWith('"') ? token : '');
    if (compact !== JSON.stringify(value)) throw new Error();
    return value;
  } catch {
    throw new SuiteStoreError('review.file-invalid');
  }
}

function exact(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))) {
    throw new SuiteStoreError('review.fields');
  }
}

export async function readReviewScope(scopePath, digest) {
  const scope = await approvedInput(scopePath, digest);
  const ids = ['storeId', 'targetId', 'workflowId', 'claimId', 'implementer', 'reviewer'];
  exact(scope, [...ids, 'dependencies']);
  if (!ids.every(key => typeof scope[key] === 'string' && ID_PATTERN.test(scope[key])) ||
      scope.implementer === scope.reviewer || !Array.isArray(scope.dependencies)) {
    throw new SuiteStoreError('review.scope-invalid');
  }
  let previous = '';
  for (const dependency of scope.dependencies) {
    const {targetId} = validateDependency(dependency);
    if (targetId <= previous) throw new SuiteStoreError('review.scope-order');
    previous = targetId;
  }
  if (!scope.dependencies.some(dep => dep.targetId === scope.targetId)) throw new SuiteStoreError('review.subject');
  return scope;
}

async function prepareImport(input, storePath, sourceStorePath, state) {
  exact(input, ['storeId', 'checkpointDigest', 'mapping']);
  const mappingAuthority = validateImportAuthority(input.mapping);
  const {sourceRunId: runId, targetId, targetSnapshot} = mappingAuthority;
  if (state.targetHeads.get(targetId)?.snapshot !== targetSnapshot) throw new SuiteStoreError('review.snapshot-mismatch', 3);
  if (state.runHeads.has(runIdentityKey({targetId, runId}))) throw new SuiteStoreError('review.already-imported', 3);
  const {record, additionalObjects, summary} = await prepareRunImport({storePath, sourceStorePath, runId, targetId, mappingAuthority});
  if (summary.state !== 'validated') throw new SuiteStoreError('review.run-not-validated', 3);
  return {type: 'run-imported', record, additionalObjects, details: {mappingAuthority, workflowId: summary.workflowId,
    resultDigest: summary.resultDigest, objectCount: record.objects.length}};
}

async function prepareClaim(input, {state, objectBytesByDigest}, approved, scopePath) {
  exact(input, ['storeId', 'checkpointDigest', 'decision', 'claimId', 'workflowId', 'targetId', 'runId',
    'headDigest', 'reviewer', 'resultDigest', 'reportDigest', 'authorityDigest', 'dependencies', 'previousClaimDigest']);
  const {targetId, workflowId, claimId, runId, headDigest, dependencies, previousClaimDigest} = input;
  if (input.decision !== 'accept-behavior') throw new SuiteStoreError('review.acceptance-required', 3);
  const supportingRun = {targetId, runId, headDigest};
  const run = state.runHeads.get(runIdentityKey(supportingRun));
  if (run?.state !== 'validated' || run.headDigest !== headDigest) throw new SuiteStoreError('review.run-mismatch', 3);
  // Only use objects from the same verified ledger as the expected checkpoint.
  const read = digest => JSON.parse(objectBytesByDigest.get(digest));
  const [start, begin, submit, validation] = run.eventDigests.map(read);
  const {implementer} = begin.payload;
  const {validator, report} = validation.payload;
  const {result} = submit.payload;
  const authorityDigest = start.payload.authority.digest;
  if (workflowId !== start.payload.workflowId || input.reviewer !== validator || validator === implementer ||
      input.authorityDigest !== authorityDigest || input.resultDigest !== result.digest ||
      input.reportDigest !== report.digest || !result.size || !report.size) {
    throw new SuiteStoreError('review.binding-mismatch', 3);
  }
  const scopeDigest = read(authorityDigest).domainAuthorityDigest;
  const scope = await approvedInput(scopePath, scopeDigest);
  exact(scope, ['storeId', 'targetId', 'workflowId', 'claimId', 'implementer', 'reviewer', 'dependencies']);
  const intended = {storeId: state.manifest.storeId, targetId, workflowId, claimId, implementer, reviewer: validator, dependencies};
  if (digestRecord(scope) !== digestRecord(intended)) throw new SuiteStoreError('review.scope-mismatch', 3);
  const prior = state.claimHeads.get(claimIdentityKey({targetId, workflowId, claimId}));
  if ((prior?.claimDigest ?? null) !== previousClaimDigest) throw new SuiteStoreError('review.previous-mismatch', 3);
  const record = validateClaim({
    format: CLAIM_FORMAT, version: VERSION, claimId, workflowId, state: 'current',
    subject: {targetId, snapshot: run.snapshot}, dependencies, previousClaimDigest,
    basis: {authorityDigest, supportingRun, recordInputs: [{id: 'acceptance', digest: approved}, {id: 'scope', digest: scopeDigest}],
      evidence: [{id: 'report', digest: report.digest}, {id: 'result', digest: result.digest}]},
  });
  for (const dep of dependencies) {
    if (state.targetHeads.get(dep.targetId)?.snapshot !== dep.sourceSnapshot) {
      throw new SuiteStoreError('review.snapshot-mismatch', 3);
    }
  }
  return {type: 'claim-registered', record, details: {implementer, validator, claim: record, claimDigest: digestRecord(record)}};
}

export async function reviewSuite({operation, storePath, storeId, sourceStorePath, inputPath, scopePath, approved, expected, apply}) {
  if (!['import', 'claim'].includes(operation)) throw new SuiteStoreError('review.operation');
  const input = await approvedInput(inputPath, approved);
  const suite = await readSuiteStore(storePath);
  if (suite.manifest.storeId !== storeId || input?.storeId !== storeId) throw new SuiteStoreError('store.id-mismatch');
  if (input.checkpointDigest !== expected || buildSuiteCheckpoint(suite.state).digest !== expected) {
    throw new SuiteStoreError('store.checkpoint-mismatch', 3);
  }
  const prepared = operation === 'import'
    ? await prepareImport(input, storePath, sourceStorePath, suite.state)
    : await prepareClaim(input, suite, approved, scopePath);
  const {type, record, details, additionalObjects} = prepared;
  const plan = {operation, storeId, previousCheckpoint: expected, approved, ...details};
  const previewDigest = digestRecord({version: '1', plan, storePath, inputPath, scopePath: scopePath ?? null, sourceStorePath: sourceStorePath ?? null,
    recordDigest: digestRecord(record)});
  if (apply === undefined) return {...plan, status: 'preview', previewDigest};
  if (apply !== previewDigest) throw new SuiteStoreError('suite.preview-mismatch', 3);
  const receipt = await appendSuiteRecord({storePath, type, record, additionalObjects, expectedCheckpoint: expected});
  return {...plan, status: 'recorded', checkpointDigest: receipt.checkpointDigest};
}
