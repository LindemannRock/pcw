/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rmdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {captureGitWorktreeTransition} from '@lindemannrock/pcw-git-adapter';
import {
  beginRun,
  computeProfileDigest,
  inspectRun,
  startRun,
  submitRun,
  validateRun,
} from '@lindemannrock/pcw-orchestrator';
import {
  buildSuiteCheckpoint,
  claimIdentityKey,
  computeCheckpointDigest,
  createStoreManifest,
  evaluateExpectationSet,
  runIdentityKey,
  validateClaim,
  validateExpectationSet,
  verifyExpectedCheckpoint,
} from '../src/index.mjs';
import {importOrchestratorV1Run} from '../src/import-v1.mjs';
import {digestBytes} from '../src/digests.mjs';
import {syncDirectory, syncParentDirectory} from '../src/durability.mjs';
import {SuiteStoreError} from '../src/errors.mjs';
import {createSuiteStoreLayout, prepareNewSuiteStoreRoot} from '../src/initialization.mjs';
import {
  createStoredSuiteCheckpoint,
  evaluateStoredExpectationSet,
  inspectSuiteStore,
} from '../src/inspection.mjs';
import {observeCommittedTransition, registerCommittedTransition as registerCommittedTransitionRaw} from '../src/observation.mjs';
import {initializeSuiteStore as initializeSuiteStoreRaw, registerSuiteClaim} from '../src/store.mjs';
import {readSafeRegularFile} from '../src/safe-read.mjs';
import {acquireLock, appendSuiteRecord, atomicImmutableWrite, releaseLock} from '../src/write-operation.mjs';

const execFileAsync = promisify(execFile);
const A = `sha256:${'a'.repeat(64)}`;
const B = `sha256:${'b'.repeat(64)}`;
const STORE_ID = 'suite-main';

function initializeSuiteStore(options) {
  return initializeSuiteStoreRaw({storeId: STORE_ID, ...options});
}

function registerCommittedTransition(options) {
  return registerCommittedTransitionRaw({storeId: STORE_ID, ...options});
}

function claim(overrides = {}) {
  return {
    format: 'proof-carrying-workflows.suite-claim',
    version: '2',
    claimId: 'docs-current',
    workflowId: 'documentation',
    subject: {targetId: 'consumer', snapshot: 'snapshot:consumer-a'},
    state: 'current',
    basis: {
      authorityDigest: A,
      recordInputs: [{id: 'internal-docs-record', digest: A}],
      evidence: [{id: 'docs-validation', digest: B}],
      supportingRun: null,
    },
    dependencies: [
      {targetId: 'base', sourceSnapshot: 'snapshot:base-a', selectors: [{kind: 'glob', value: 'src/**'}]},
      {targetId: 'consumer', sourceSnapshot: 'snapshot:consumer-a', selectors: [{kind: 'glob', value: 'src/**'}]},
    ],
    previousClaimDigest: null,
    ...overrides,
  };
}

function expectationSet(state, expectations = [{targetId: 'consumer', workflowId: 'documentation', claimId: 'docs-current'}]) {
  return {
    format: 'proof-carrying-workflows.suite-expectation-set',
    version: '2',
    expectationSetId: 'suite-required',
    checkpointDigest: state === null ? A : buildSuiteCheckpoint(state).digest,
    expectations,
  };
}

function transition(baselineSnapshot, resultSnapshot, changes) {
  return {baselineSnapshot, resultSnapshot, changes, transitionDigest: A};
}

function evaluationState(claimValue = claim()) {
  return {
    manifest: {format: 'proof-carrying-workflows.suite-store', version: '2', storeId: STORE_ID, objectAlgorithm: 'sha256', ledger: 'canonical-single-chain'},
    eventCount: 4,
    ledgerHeadDigest: A,
    targetHeads: new Map([
      ['base', {targetId: 'base', snapshot: 'snapshot:base-b', transitionDigest: A}],
      ['consumer', {targetId: 'consumer', snapshot: 'snapshot:consumer-b', transitionDigest: B}],
    ]),
    claimHeads: new Map([[claimIdentityKey({targetId: 'consumer', workflowId: 'documentation', claimId: 'docs-current'}), {targetId: 'consumer', workflowId: 'documentation', claimId: 'docs-current', claimDigest: A, claim: claimValue}]]),
    runHeads: new Map([[runIdentityKey({targetId: 'consumer', runId: 'run-1'}), {targetId: 'consumer', runId: 'run-1', headDigest: A, runDigest: A}]]),
    targetTransitions: new Map([
      ['base', [transition('snapshot:base-a', 'snapshot:base-b', [{action: 'modify', path: 'README.md'}])]],
      ['consumer', [transition('snapshot:consumer-a', 'snapshot:consumer-b', [{action: 'modify', path: 'docs/guide.md'}])]],
    ]),
  };
}

async function storedExpectationSet(storePath) {
  return expectationSet(await inspectSuiteStore({storePath}));
}

async function withTemporaryDirectory(callback) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-suite-store.')));
  try { return await callback(root); } finally { await rm(root, {recursive: true, force: true}); }
}

async function git(cwd, args) {
  return (await execFileAsync('git', args, {cwd, encoding: 'utf8'})).stdout.trim();
}

async function createRepository(path, files = {'README.md': 'initial\n'}) {
  await mkdir(path);
  await git(path, ['init', '--quiet', '--initial-branch=main']);
  await git(path, ['config', 'user.email', 'suite@example.invalid']);
  await git(path, ['config', 'user.name', 'Suite Store Test']);
  for (const [name, contents] of Object.entries(files)) {
    await mkdir(join(path, name, '..'), {recursive: true});
    await writeFile(join(path, name), contents);
  }
  await git(path, ['add', '--all']);
  await git(path, ['commit', '--quiet', '-m', 'initial']);
  return git(path, ['rev-parse', 'HEAD']);
}

async function commitFile(repository, path, contents, message) {
  await mkdir(join(repository, path, '..'), {recursive: true});
  await writeFile(join(repository, path), contents);
  await git(repository, ['add', '--all']);
  await git(repository, ['commit', '--quiet', '-m', message]);
  return git(repository, ['rev-parse', 'HEAD']);
}

function v1Profile() {
  return {
    format: 'proof-carrying-workflows.profile',
    version: '1',
    id: 'suite-import',
    displayName: 'Suite import fixture',
    workflows: [{id: 'review', displayName: 'Review'}],
  };
}

async function createValidatedV1Run(root, target) {
  const storePath = join(root, 'v1-store');
  const profile = v1Profile();
  const capture = await captureGitWorktreeTransition({repositoryPath: target, baselineRevision: 'HEAD'});
  const authority = {
    format: 'proof-carrying-workflows.run-authority',
    version: '1',
    id: 'suite-import-authority',
    profileId: profile.id,
    profileDigest: computeProfileDigest(profile),
    workflowId: 'review',
    baselineSnapshot: capture.repositoryState.resultSnapshot,
    domainAuthorityDigest: A,
  };
  const started = await startRun({profile, workflowId: 'review', targetPath: target, authority, storePath});
  await beginRun({storePath, runId: started.runId, implementer: 'writer'});
  await submitRun({storePath, runId: started.runId, implementer: 'writer', resultBytes: Buffer.from('result artifact\n')});
  await validateRun({storePath, runId: started.runId, validator: 'validator', decision: 'valid', reportBytes: Buffer.from('validated\n')});
  return {storePath, runId: started.runId, summary: await inspectRun({storePath, runId: started.runId})};
}

async function filesystemSnapshot(path) {
  const stats = await lstat(path, {bigint: true}).catch(() => null);
  if (stats === null) return null;
  const common = {kind: stats.isDirectory() ? 'directory' : stats.isFile() ? 'file' : stats.isSymbolicLink() ? 'symlink' : 'other', size: stats.size.toString(), mtime: stats.mtimeNs.toString()};
  if (stats.isFile()) return {...common, bytes: (await readFile(path)).toString('hex')};
  if (!stats.isDirectory()) return common;
  const entries = {};
  for (const name of (await readdir(path)).sort()) entries[name] = await filesystemSnapshot(join(path, name));
  return {...common, entries};
}

function withoutMtime(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'mtime').map(([key, entry]) => [key, withoutMtime(entry)]));
}

test('claim and expectation contracts are exact, sorted, and contain no relationship flag', () => {
  assert.deepEqual(validateClaim(claim()), claim());
  assert.throws(() => validateClaim({...claim(), relationship: 'cross-target'}), {code: 'contract.claim'});
  assert.throws(() => validateClaim({...claim(), state: 'stale'}), {code: 'contract.claim'});
  assert.throws(() => validateClaim({...claim(), basis: undefined, authorityDigest: A}), {code: 'contract.claim'});
  const bad = claim({dependencies: [...claim().dependencies].reverse()});
  assert.throws(() => validateClaim(bad), {code: 'contract.claim'});
  assert.throws(() => validateClaim(claim({dependencies: [claim().dependencies[0]]})), {code: 'contract.claim'});
  assert.throws(() => validateExpectationSet(expectationSet(null, [{targetId: '/private/target', workflowId: 'docs', claimId: 'x'}])), {code: 'contract.expectation-set'});
});

test('default pure import graph excludes filesystem, Git, process, and network capabilities', async () => {
  const pending = [fileURLToPath(new URL('../src/index.mjs', import.meta.url))];
  const visited = new Set();
  const prohibited = new Set(['node:fs', 'node:fs/promises', 'node:child_process', 'node:http', 'node:https', 'node:net', 'node:dgram', 'node:dns', 'node:worker_threads']);
  while (pending.length > 0) {
    const file = await realpath(pending.pop());
    if (visited.has(file)) continue;
    visited.add(file);
    const source = await readFile(file, 'utf8');
    for (const match of source.matchAll(/(?:from\s+|import\s*\()(['"])([^'"]+)\1/gu)) {
      const specifier = match[2];
      assert.equal(prohibited.has(specifier), false, `${file}: ${specifier}`);
      assert.equal(specifier.includes('git-adapter'), false, `${file}: ${specifier}`);
      if (specifier.startsWith('.')) pending.push(resolve(dirname(file), specifier));
      else if (specifier.startsWith('@lindemannrock/pcw-')) pending.push(fileURLToPath(import.meta.resolve(specifier)));
    }
  }
  assert.ok(visited.size > 8);
});

test('inspection import graph excludes write, Git observation, and v1 import capabilities', async () => {
  const pending = [fileURLToPath(new URL('../src/inspection.mjs', import.meta.url))];
  const visited = new Set();
  while (pending.length > 0) {
    const file = await realpath(pending.pop());
    if (visited.has(file)) continue;
    visited.add(file);
    const source = await readFile(file, 'utf8');
    for (const forbidden of ['write-operation.mjs', 'durability.mjs', 'observation.mjs', 'import-v1.mjs', '@lindemannrock/pcw-git-adapter', 'node:child_process', 'node:net']) {
      assert.equal(source.includes(forbidden), false, `${file}: ${forbidden}`);
    }
    for (const match of source.matchAll(/from\s+(['"])([^'"]+)\1/gu)) {
      const specifier = match[2];
      if (specifier.startsWith('.')) pending.push(resolve(dirname(file), specifier));
      else if (specifier.startsWith('@lindemannrock/pcw-')) pending.push(fileURLToPath(import.meta.resolve(specifier)));
    }
  }
  assert.ok(visited.size > 8);
});

test('harmless self and cross-target advancement carries a claim forward as current', () => {
  const state = evaluationState();
  const result = evaluateExpectationSet(expectationSet(state), state);
  assert.equal(result.status, 'current');
  assert.equal(result.results[0].status, 'current');
  assert.deepEqual(result.results[0].invalidations, []);
});

test('status queries reject a different verified checkpoint and require composite byte order', () => {
  const state = evaluationState();
  const query = expectationSet(state);
  state.ledgerHeadDigest = B;
  assert.throws(() => evaluateExpectationSet(query, state), {code: 'evaluation.checkpoint-mismatch'});
  assert.throws(() => validateExpectationSet(expectationSet(state, [
    {targetId: 'z', workflowId: 'audit', claimId: 'current'},
    {targetId: 'a', workflowId: 'audit', claimId: 'current'},
  ])), {code: 'contract.expectation-set'});
});

test('matching cross-target changes invalidate and derive the relationship', () => {
  const state = evaluationState();
  state.targetTransitions.set('base', [transition('snapshot:base-a', 'snapshot:base-b', [{action: 'modify', path: 'src/shared.mjs'}])]);
  const result = evaluateExpectationSet(expectationSet(state), state);
  assert.equal(result.results[0].status, 'invalidated');
  assert.equal(result.results[0].invalidations[0].relationship, 'cross-target');
});

test('matching local changes invalidate and derive self without serializing it', () => {
  const state = evaluationState();
  state.targetTransitions.set('consumer', [transition('snapshot:consumer-a', 'snapshot:consumer-b', [{action: 'modify', path: 'src/local.mjs'}])]);
  const result = evaluateExpectationSet(expectationSet(state), state);
  assert.equal(result.results[0].status, 'invalidated');
  assert.equal(result.results[0].invalidations[0].relationship, 'self');
  assert.equal(JSON.stringify(claim()).includes('relationship'), false);
});

test('unknown dependency proof is indeterminate, a missing claim is missing, and run-head drift is stale', () => {
  const unknown = evaluationState();
  unknown.targetHeads.delete('base');
  assert.equal(evaluateExpectationSet(expectationSet(unknown), unknown).results[0].status, 'indeterminate');
  const missing = evaluationState();
  missing.claimHeads.clear();
  assert.equal(evaluateExpectationSet(expectationSet(missing), missing).results[0].status, 'missing');
  const staleClaim = claim();
  staleClaim.basis.supportingRun = {targetId: 'consumer', runId: 'run-1', headDigest: A};
  const stale = evaluationState(staleClaim);
  stale.runHeads.set(runIdentityKey({targetId: 'consumer', runId: 'run-1'}), {targetId: 'consumer', runId: 'run-1', headDigest: B, runDigest: B});
  assert.equal(evaluateExpectationSet(expectationSet(stale), stale).results[0].status, 'stale');
});

test('forked or incomplete proof is indeterminate while a unique harmless multi-hop chain is current', () => {
  const unique = evaluationState();
  unique.targetHeads.set('base', {targetId: 'base', snapshot: 'snapshot:base-c', transitionDigest: A});
  unique.targetTransitions.set('base', [
    transition('snapshot:base-a', 'snapshot:base-b', [{action: 'modify', path: 'README.md'}]),
    transition('snapshot:base-b', 'snapshot:base-c', [{action: 'modify', path: 'docs/guide.md'}]),
  ]);
  assert.equal(evaluateExpectationSet(expectationSet(unique), unique).results[0].status, 'current');
  const forked = evaluationState();
  forked.targetHeads.set('base', {targetId: 'base', snapshot: 'snapshot:base-c', transitionDigest: A});
  forked.targetTransitions.set('base', [
    transition('snapshot:base-a', 'snapshot:base-b', []),
    transition('snapshot:base-b', 'snapshot:base-c', []),
    transition('snapshot:base-a', 'snapshot:base-x', []),
    transition('snapshot:base-x', 'snapshot:base-c', []),
  ]);
  assert.equal(evaluateExpectationSet(expectationSet(forked), forked).results[0].status, 'indeterminate');
  const incomplete = evaluationState();
  incomplete.targetTransitions.set('base', []);
  assert.equal(evaluateExpectationSet(expectationSet(incomplete), incomplete).results[0].status, 'indeterminate');
});

test('one demonstrated invalidation takes precedence over a separate indeterminate dependency', () => {
  const value = claim({dependencies: [
    {targetId: 'base', sourceSnapshot: 'snapshot:base-a', selectors: [{kind: 'glob', value: 'src/**'}]},
    {targetId: 'consumer', sourceSnapshot: 'snapshot:consumer-a', selectors: [{kind: 'glob', value: 'src/**'}]},
    {targetId: 'unknown', sourceSnapshot: 'snapshot:unknown-a', selectors: [{kind: 'glob', value: 'src/**'}]},
  ]});
  value.basis.supportingRun = {targetId: 'consumer', runId: 'run-1', headDigest: A};
  const state = evaluationState(value);
  state.runHeads.set(runIdentityKey(value.basis.supportingRun),
    {targetId: 'consumer', runId: 'run-1', headDigest: B, runDigest: B});
  state.targetTransitions.set('base', [transition('snapshot:base-a', 'snapshot:base-b', [{action: 'modify', path: 'src/shared.mjs'}])]);
  const [row] = evaluateExpectationSet(expectationSet(state), state).results;
  assert.equal(row.status, 'invalidated');
  assert.deepEqual(row.blockers, [{targetId: 'unknown', reason: 'indeterminate'}, {targetId: 'consumer', reason: 'stale'}]);
});

test('checkpoint heads sort deterministically and expected digest verification is external-only', () => {
  const state = evaluationState();
  state.manifest = {format: 'proof-carrying-workflows.suite-store', version: '2', storeId: STORE_ID, objectAlgorithm: 'sha256', ledger: 'canonical-single-chain'};
  state.eventCount = 3;
  state.ledgerHeadDigest = A;
  const first = buildSuiteCheckpoint(state);
  const second = buildSuiteCheckpoint({...state, targetHeads: new Map([...state.targetHeads].reverse())});
  assert.deepEqual(second, first);
  assert.equal(computeCheckpointDigest(first.checkpoint), first.digest);
  assert.equal(verifyExpectedCheckpoint(first.checkpoint, first.digest).matched, true);
  assert.throws(() => verifyExpectedCheckpoint(first.checkpoint, B), {code: 'checkpoint.digest-mismatch'});
  assert.equal(JSON.stringify(first).includes('/Users/'), false);
  assert.equal(JSON.stringify(first).includes('signature'), false);
});

test('store initialization is strict and inspection is byte-for-byte read-only', async () => withTemporaryDirectory(async (root) => {
  const storePath = join(root, 'suite');
  await initializeSuiteStore({storePath});
  const before = await filesystemSnapshot(storePath);
  const state = await inspectSuiteStore({storePath});
  assert.equal(state.eventCount, 0);
  const checkpoint = await createStoredSuiteCheckpoint({storePath});
  assert.equal(checkpoint.checkpoint.ledger.headDigest, null);
  assert.deepEqual(await filesystemSnapshot(storePath), before);
}));

test('initialization reports manifest rollback cleanup failure and touches no preexisting path', async () => withTemporaryDirectory(async (root) => {
  const storePath = join(root, 'suite');
  await mkdir(storePath, {mode: 0o700});
  await assert.rejects(createSuiteStoreLayout(storePath, false, createStoreManifest(STORE_ID), {
    readStore: async () => { throw new Error('injected layout failure'); },
    unlinkFile: async () => { throw new Error('injected manifest cleanup failure'); },
  }), (error) => {
    assert.equal(error.code, 'store.initialization-rollback-cleanup-failed');
    assert.equal(error.exitCode, 5);
    assert.equal(error.originalCode, 'store.layout-failed');
    assert.deepEqual(error.cleanupFailures, ['manifest-unlink']);
    return true;
  });
  assert.deepEqual(await readdir(storePath), ['manifest.json']);
}));

test('initialization reports call-owned subdirectory rollback cleanup failure', async () => withTemporaryDirectory(async (root) => {
  const storePath = join(root, 'suite');
  await mkdir(storePath, {mode: 0o700});
  await assert.rejects(createSuiteStoreLayout(storePath, false, createStoreManifest(STORE_ID), {
    readStore: async () => { throw new Error('injected layout failure'); },
    removeDirectory: async (path) => {
      if (path === join(storePath, 'tmp')) throw new Error('injected directory cleanup failure');
      return rmdir(path);
    },
  }), (error) => {
    assert.equal(error.code, 'store.initialization-rollback-cleanup-failed');
    assert.deepEqual(error.cleanupFailures, ['layout-directory-remove:tmp']);
    return true;
  });
  assert.deepEqual(await readdir(storePath), ['tmp']);
}));

test('initialization reports new-root rollback cleanup failure after removing its contents', async () => withTemporaryDirectory(async (root) => {
  const storePath = join(root, 'suite');
  await mkdir(storePath, {mode: 0o700});
  await assert.rejects(createSuiteStoreLayout(storePath, true, createStoreManifest(STORE_ID), {
    readStore: async () => { throw new Error('injected layout failure'); },
    removeDirectory: async (path) => {
      if (path === storePath) throw new Error('injected root cleanup failure');
      return rmdir(path);
    },
  }), (error) => {
    assert.equal(error.code, 'store.initialization-rollback-cleanup-failed');
    assert.deepEqual(error.cleanupFailures, ['new-root-remove']);
    return true;
  });
  assert.deepEqual(await readdir(storePath), []);
}));

test('initialization reports existing-root synchronization rollback failure', async () => withTemporaryDirectory(async (root) => {
  const storePath = join(root, 'suite');
  await mkdir(storePath, {mode: 0o700});
  let syncCount = 0;
  await assert.rejects(createSuiteStoreLayout(storePath, false, createStoreManifest(STORE_ID), {
    readStore: async () => { throw new Error('injected layout failure'); },
    synchronizeDirectory: async (path) => {
      syncCount += 1;
      if (syncCount === 3) throw new Error('injected cleanup sync failure');
      return syncDirectory(path);
    },
  }), (error) => {
    assert.equal(error.code, 'store.initialization-rollback-cleanup-failed');
    assert.deepEqual(error.cleanupFailures, ['existing-root-sync']);
    return true;
  });
  assert.deepEqual(await readdir(storePath), []);
}));

test('initialization reports parent synchronization failure after removing a new root', async () => withTemporaryDirectory(async (root) => {
  const storePath = join(root, 'suite');
  await mkdir(storePath, {mode: 0o700});
  await assert.rejects(createSuiteStoreLayout(storePath, true, createStoreManifest(STORE_ID), {
    readStore: async () => { throw new Error('injected layout failure'); },
    synchronizeParentDirectory: async () => { throw new Error('injected parent sync failure'); },
  }), (error) => {
    assert.equal(error.code, 'store.initialization-rollback-cleanup-failed');
    assert.deepEqual(error.cleanupFailures, ['parent-directory-sync']);
    return true;
  });
  assert.equal(await lstat(storePath).catch(() => null), null);
}));

test('new-root preparation preserves its original parent-sync failure after complete rollback', async () => withTemporaryDirectory(async (root) => {
  const storePath = join(root, 'suite');
  let syncCount = 0;
  await assert.rejects(prepareNewSuiteStoreRoot(storePath, {
    synchronizeParentDirectory: async (path) => {
      syncCount += 1;
      if (syncCount === 1) throw new SuiteStoreError('store.injected-parent-sync');
      return syncParentDirectory(path);
    },
  }), {code: 'store.injected-parent-sync'});
  assert.equal(syncCount, 2);
  assert.equal(await lstat(storePath).catch(() => null), null);
}));

test('new-root preparation reports removal failure and retains only the call-owned empty root', async () => withTemporaryDirectory(async (root) => {
  const storePath = join(root, 'suite');
  let syncCount = 0;
  await assert.rejects(prepareNewSuiteStoreRoot(storePath, {
    removeDirectory: async () => { throw new Error('injected root cleanup failure'); },
    synchronizeParentDirectory: async (path) => {
      syncCount += 1;
      if (syncCount === 1) throw new SuiteStoreError('store.injected-parent-sync');
      return syncParentDirectory(path);
    },
  }), (error) => {
    assert.equal(error.code, 'store.initialization-rollback-cleanup-failed');
    assert.equal(error.originalCode, 'store.injected-parent-sync');
    assert.deepEqual(error.cleanupFailures, ['new-root-remove']);
    return true;
  });
  assert.equal(syncCount, 2);
  assert.deepEqual(await readdir(storePath), []);
}));

test('new-root preparation reports cleanup parent-sync failure after removing the root', async () => withTemporaryDirectory(async (root) => {
  const storePath = join(root, 'suite');
  let syncCount = 0;
  await assert.rejects(prepareNewSuiteStoreRoot(storePath, {
    synchronizeParentDirectory: async () => {
      syncCount += 1;
      throw new SuiteStoreError(syncCount === 1 ? 'store.injected-parent-sync' : 'store.injected-cleanup-sync');
    },
  }), (error) => {
    assert.equal(error.code, 'store.initialization-rollback-cleanup-failed');
    assert.equal(error.originalCode, 'store.injected-parent-sync');
    assert.deepEqual(error.cleanupFailures, ['parent-directory-sync']);
    return true;
  });
  assert.equal(syncCount, 2);
  assert.equal(await lstat(storePath).catch(() => null), null);
}));

test('new-root preparation never removes a preexisting root when creation loses a race', async () => withTemporaryDirectory(async (root) => {
  const storePath = join(root, 'suite');
  await mkdir(storePath, {mode: 0o700});
  await writeFile(join(storePath, 'owner-data'), 'keep\n', {mode: 0o600});
  let removalCalled = false;
  await assert.rejects(prepareNewSuiteStoreRoot(storePath, {
    removeDirectory: async () => { removalCalled = true; },
  }), {code: 'EEXIST'});
  assert.equal(removalCalled, false);
  assert.equal(await readFile(join(storePath, 'owner-data'), 'utf8'), 'keep\n');
}));

test('portable store IDs distinguish otherwise empty checkpoints and are immutable on reuse', async () => withTemporaryDirectory(async (root) => {
  const alphaPath = join(root, 'alpha');
  const betaPath = join(root, 'beta');
  await initializeSuiteStoreRaw({storePath: alphaPath, storeId: 'suite-alpha'});
  await initializeSuiteStoreRaw({storePath: betaPath, storeId: 'suite-beta'});
  const alpha = await createStoredSuiteCheckpoint({storePath: alphaPath});
  const beta = await createStoredSuiteCheckpoint({storePath: betaPath});
  assert.notEqual(alpha.digest, beta.digest);
  assert.equal((await inspectSuiteStore({storePath: alphaPath})).manifest.storeId, 'suite-alpha');
  await assert.rejects(initializeSuiteStoreRaw({storePath: alphaPath, storeId: 'suite-other'}), {code: 'store.id-mismatch'});
}));

test('existing malformed or partial roots reject without normalization or repair', async () => withTemporaryDirectory(async (root) => {
  for (const name of ['extra', 'partial']) {
    const storePath = join(root, name);
    await mkdir(storePath);
    await mkdir(join(storePath, 'objects'));
    await writeFile(join(storePath, name === 'extra' ? 'owner.txt' : 'objects/owner.txt'), 'preserve\n');
    const before = await filesystemSnapshot(storePath);
    await assert.rejects(initializeSuiteStore({storePath}));
    assert.deepEqual(await filesystemSnapshot(storePath), before);
  }
}));

test('suite store directories and files require private current-owner modes', async () => withTemporaryDirectory(async (root) => {
  const permissive = join(root, 'permissive');
  await mkdir(permissive, {mode: 0o755});
  const before = await filesystemSnapshot(permissive);
  await assert.rejects(initializeSuiteStore({storePath: permissive}), {code: 'store.path-unsafe'});
  assert.deepEqual(await filesystemSnapshot(permissive), before);

  const storePath = join(root, 'suite');
  await initializeSuiteStore({storePath});
  await chmod(join(storePath, 'objects'), 0o755);
  await assert.rejects(inspectSuiteStore({storePath}), {code: 'store.layout-unsafe'});
  await chmod(join(storePath, 'objects'), 0o700);
  await chmod(join(storePath, 'manifest.json'), 0o644);
  await assert.rejects(inspectSuiteStore({storePath}), {code: 'store.manifest-unsafe'});
}));

test('store and target overlap or symlink aliases reject before mutation', async () => withTemporaryDirectory(async (root) => {
  const target = join(root, 'target');
  await createRepository(target);
  await assert.rejects(initializeSuiteStore({storePath: join(target, '.pcw'), targetPaths: [target]}), {code: 'store.path-overlap'});
  assert.equal(await lstat(join(target, '.pcw')).catch(() => null), null);
  const alias = join(root, 'target-alias');
  await symlink(target, alias);
  await assert.rejects(initializeSuiteStore({storePath: join(root, 'suite'), targetPaths: [alias]}), {code: 'store.path-overlap'});
  assert.equal(await lstat(join(root, 'suite')).catch(() => null), null);
}));

test('caught failed append removes every call-owned object and ledger entry', async () => withTemporaryDirectory(async (root) => {
  const storePath = join(root, 'suite');
  await initializeSuiteStore({storePath});
  const before = await filesystemSnapshot(storePath);
  await assert.rejects(registerSuiteClaim({storePath, claim: claim()}), {code: 'store.claim-target-missing'});
  assert.deepEqual(withoutMtime(await filesystemSnapshot(storePath)), withoutMtime(before));
}));

test('active or partial writer residue fails closed without read-side cleanup', async () => withTemporaryDirectory(async (root) => {
  const storePath = join(root, 'suite');
  await initializeSuiteStore({storePath});
  await writeFile(join(storePath, 'locks', 'write'), 'interrupted\n');
  await writeFile(join(storePath, 'tmp', 'write-residue'), 'partial\n');
  const before = await filesystemSnapshot(storePath);
  await assert.rejects(inspectSuiteStore({storePath}), {code: 'store.busy'});
  assert.deepEqual(await filesystemSnapshot(storePath), before);
}));

test('a held global writer lock rejects another append without modifying content', async () => withTemporaryDirectory(async (root) => {
  const storePath = join(root, 'suite');
  await initializeSuiteStore({storePath});
  await writeFile(join(storePath, 'locks', 'write'), 'writer\n');
  const before = withoutMtime(await filesystemSnapshot(storePath));
  await assert.rejects(registerSuiteClaim({storePath, claim: claim()}), {code: 'store.busy'});
  assert.deepEqual(withoutMtime(await filesystemSnapshot(storePath)), before);
}));

test('lock acquisition never removes a lock owned by a concurrent holder', async () => withTemporaryDirectory(async (root) => {
  const storePath = join(root, 'suite');
  await initializeSuiteStore({storePath});
  const holder = await acquireLock(storePath);
  try {
    const before = await readFile(holder.path, 'utf8');
    await assert.rejects(acquireLock(storePath), {code: 'store.concurrent-conflict'});
    assert.equal(await readFile(holder.path, 'utf8'), before);
  } finally {
    await holder.handle.close();
    await rm(holder.path);
  }
}));

test('injected temp and lock cleanup failures are explicit and leave fail-closed residue', async () => withTemporaryDirectory(async (root) => {
  const storePath = join(root, 'suite');
  await initializeSuiteStore({storePath});
  const bytes = Buffer.from('cleanup fixture\n');
  const finalPath = join(storePath, 'objects', digestBytes(bytes).slice('sha256:'.length));
  await assert.rejects(atomicImmutableWrite(storePath, finalPath, bytes, {
    unlinkFile: async () => { throw new Error('injected unlink failure'); },
  }), (error) => error.code === 'store.temporary-cleanup-failed' && error.published === true);
  assert.equal((await readdir(join(storePath, 'tmp'))).length, 1);
  await assert.rejects(inspectSuiteStore({storePath}), {code: 'store.partial-write'});

  const secondStore = join(root, 'suite-lock');
  await initializeSuiteStore({storePath: secondStore});
  const holder = await acquireLock(secondStore);
  await assert.rejects(releaseLock(holder, {unlinkFile: async () => { throw new Error('injected lock unlink'); }}), {code: 'store.lock-cleanup-failed'});
  assert.equal(await readFile(holder.path, 'utf8'), 'pcw suite-store writer\n');
  await assert.rejects(inspectSuiteStore({storePath: secondStore}), {code: 'store.busy'});
}));

test('a preview checkpoint guards the append even when another target advanced before lock acquisition', async () => withTemporaryDirectory(async root => {
  const storePath = join(root, 'suite');
  const repositoryPath = join(root, 'repo');
  const head = await createRepository(repositoryPath);
  await initializeSuiteStore({storePath});
  const expectedCheckpoint = (await createStoredSuiteCheckpoint({storePath})).digest;
  const observe = targetId => observeCommittedTransition({repositoryPath, targetId, baselineRevision: head, resultRevision: head});
  const append = record => appendSuiteRecord({storePath, type: 'transition-registered', record, expectedCheckpoint});
  const other = await observe('other');
  const receipt = await append(await observe('first'));
  assert.notEqual(receipt.checkpointDigest, expectedCheckpoint);
  await assert.rejects(append(other), {code: 'store.checkpoint-mismatch'});
  assert.equal((await createStoredSuiteCheckpoint({storePath})).digest, receipt.checkpointDigest);
  assert.deepEqual(await readdir(join(storePath, 'locks')), []);
  assert.deepEqual(await readdir(join(storePath, 'tmp')), []);
}));

test('nofollow reads reject preexisting symlinks and an injected metadata-to-open swap', async () => withTemporaryDirectory(async (root) => {
  const original = join(root, 'record.json');
  const other = join(root, 'other.json');
  const alias = join(root, 'alias.json');
  await writeFile(original, 'original\n');
  await writeFile(other, 'different\n');
  await chmod(original, 0o600);
  await chmod(other, 0o600);
  await symlink(original, alias);
  await assert.rejects(readSafeRegularFile(alias, 'safe.read'), {code: 'safe.read'});
  const backup = join(root, 'backup.json');
  await assert.rejects(readSafeRegularFile(original, 'safe.read', 1024, {afterMetadata: async () => {
    await rename(original, backup);
    await writeFile(original, 'replacement\n');
    await chmod(original, 0o600);
  }}), {code: 'safe.read'});
  const postOpen = join(root, 'post-open.json');
  const postBackup = join(root, 'post-backup.json');
  await writeFile(postOpen, 'before\n', {mode: 0o600});
  await assert.rejects(readSafeRegularFile(postOpen, 'safe.read', 1024, {afterRead: async () => {
    await rename(postOpen, postBackup);
    await writeFile(postOpen, 'after\n', {mode: 0o600});
  }}), {code: 'safe.read'});
}));

test('committed observation registers verified portable transitions without local paths', async () => withTemporaryDirectory(async (root) => {
  const target = join(root, 'target');
  const initial = await createRepository(target);
  const result = await commitFile(target, 'src/value.mjs', 'export const value = 1;\n', 'change');
  const storePath = join(root, 'suite');
  await registerCommittedTransition({storePath, targetId: 'target', repositoryPath: target, baselineRevision: initial, resultRevision: result});
  const state = await inspectSuiteStore({storePath});
  assert.equal(state.targetHeads.get('target').snapshot.startsWith('git-tree:sha1:'), true);
  assert.equal(JSON.stringify([...state.targetHeads.values()]).includes(root), false);
}));

test('tampered ledger and symlink-substituted objects fail verification without repair', async () => withTemporaryDirectory(async (root) => {
  const target = join(root, 'target');
  const head = await createRepository(target);
  const storePath = join(root, 'suite');
  await registerCommittedTransition({storePath, targetId: 'target', repositoryPath: target, baselineRevision: head, resultRevision: head});
  const ledgerName = (await readdir(join(storePath, 'ledger')))[0];
  await writeFile(join(storePath, 'ledger', ledgerName), '{}\n');
  const tampered = await filesystemSnapshot(storePath);
  await assert.rejects(inspectSuiteStore({storePath}), {code: 'store.ledger-event-tampered'});
  assert.deepEqual(await filesystemSnapshot(storePath), tampered);

  const secondStore = join(root, 'suite-symlink');
  await registerCommittedTransition({storePath: secondStore, targetId: 'target', repositoryPath: target, baselineRevision: head, resultRevision: head});
  const objectName = (await readdir(join(secondStore, 'objects')))[0];
  const bytes = await readFile(join(secondStore, 'objects', objectName));
  const outside = join(root, 'outside-object');
  await writeFile(outside, bytes);
  await rm(join(secondStore, 'objects', objectName));
  await symlink(outside, join(secondStore, 'objects', objectName));
  const substituted = await filesystemSnapshot(secondStore);
  await assert.rejects(inspectSuiteStore({storePath: secondStore}), {code: 'store.object-layout-unsafe'});
  assert.deepEqual(await filesystemSnapshot(secondStore), substituted);
}));

test('v1 import copies source event and object bytes unchanged and creates no claim', async () => withTemporaryDirectory(async (root) => {
  const target = join(root, 'target');
  const head = await createRepository(target);
  const source = await createValidatedV1Run(root, target);
  const storePath = join(root, 'suite');
  await registerCommittedTransition({storePath, targetId: 'consumer', repositoryPath: target, baselineRevision: head, resultRevision: head});
  const authority = {
    format: 'proof-carrying-workflows.orchestrator-v1-import-authority',
    version: '2',
    id: 'mapping-1',
    targetId: 'consumer',
    sourceRunId: source.runId,
    sourceHeadDigest: source.summary.headEventDigest,
    targetSnapshot: source.summary.baselineSnapshot,
  };
  await importOrchestratorV1Run({storePath, sourceStorePath: source.storePath, runId: source.runId, targetId: 'consumer', mappingAuthority: authority});
  const state = await inspectSuiteStore({storePath});
  assert.equal(state.runHeads.get(runIdentityKey({targetId: 'consumer', runId: source.runId})).headDigest, source.summary.headEventDigest);
  assert.equal(state.claimHeads.size, 0);
  const eventNames = (await readdir(join(source.storePath, 'runs', source.runId))).sort();
  for (const name of eventNames) {
    const sourceBytes = await readFile(join(source.storePath, 'runs', source.runId, name));
    assert.deepEqual(await readFile(join(storePath, 'objects', name.slice(7, 71))), sourceBytes);
  }
  const objectNames = await readdir(join(source.storePath, 'objects'));
  for (const name of objectNames) assert.deepEqual(await readFile(join(storePath, 'objects', name)), await readFile(join(source.storePath, 'objects', name)));
}));

test('v1 import authority mismatch rejects before destination or source mutation', async () => withTemporaryDirectory(async (root) => {
  const target = join(root, 'target');
  const head = await createRepository(target);
  const source = await createValidatedV1Run(root, target);
  const storePath = join(root, 'suite');
  await registerCommittedTransition({storePath, targetId: 'consumer', repositoryPath: target, baselineRevision: head, resultRevision: head});
  const sourceBefore = await filesystemSnapshot(source.storePath);
  const destinationBefore = withoutMtime(await filesystemSnapshot(storePath));
  await assert.rejects(importOrchestratorV1Run({
    storePath,
    sourceStorePath: source.storePath,
    runId: source.runId,
    targetId: 'consumer',
    mappingAuthority: {
      format: 'proof-carrying-workflows.orchestrator-v1-import-authority', version: '2', id: 'wrong', targetId: 'consumer',
      sourceRunId: source.runId, sourceHeadDigest: B, targetSnapshot: source.summary.baselineSnapshot,
    },
  }), {code: 'import.authority-mismatch'});
  assert.deepEqual(await filesystemSnapshot(source.storePath), sourceBefore);
  assert.deepEqual(withoutMtime(await filesystemSnapshot(storePath)), destinationBefore);
}));

test('one v1 run ID may be mapped independently to two targets without conflation', async () => withTemporaryDirectory(async (root) => {
  const firstTarget = join(root, 'first');
  const secondTarget = join(root, 'second');
  const firstHead = await createRepository(firstTarget);
  const secondHead = await createRepository(secondTarget);
  const source = await createValidatedV1Run(root, firstTarget);
  const storePath = join(root, 'suite');
  await registerCommittedTransition({storePath, targetId: 'first', repositoryPath: firstTarget, baselineRevision: firstHead, resultRevision: firstHead});
  await registerCommittedTransition({storePath, targetId: 'second', repositoryPath: secondTarget, baselineRevision: secondHead, resultRevision: secondHead});
  for (const targetId of ['first', 'second']) {
    await importOrchestratorV1Run({
      storePath,
      sourceStorePath: source.storePath,
      runId: source.runId,
      targetId,
      mappingAuthority: {
        format: 'proof-carrying-workflows.orchestrator-v1-import-authority', version: '2', id: `mapping-${targetId}`, targetId,
        sourceRunId: source.runId, sourceHeadDigest: source.summary.headEventDigest, targetSnapshot: source.summary.baselineSnapshot,
      },
    });
  }
  const state = await inspectSuiteStore({storePath});
  assert.equal(state.runHeads.size, 2);
  assert.equal(state.runHeads.get(runIdentityKey({targetId: 'first', runId: source.runId})).targetId, 'first');
  assert.equal(state.runHeads.get(runIdentityKey({targetId: 'second', runId: source.runId})).targetId, 'second');
  const checkpoint = (await createStoredSuiteCheckpoint({storePath})).checkpoint;
  assert.deepEqual(checkpoint.runHeads.map(({targetId}) => targetId), ['first', 'second']);
}));

test('composite claim identities coexist across targets and workflows with nullable supporting runs', async () => withTemporaryDirectory(async (root) => {
  const firstTarget = join(root, 'first');
  const secondTarget = join(root, 'second');
  const firstHead = await createRepository(firstTarget);
  const secondHead = await createRepository(secondTarget);
  const storePath = join(root, 'suite');
  await registerCommittedTransition({storePath, targetId: 'first', repositoryPath: firstTarget, baselineRevision: firstHead, resultRevision: firstHead});
  await registerCommittedTransition({storePath, targetId: 'second', repositoryPath: secondTarget, baselineRevision: secondHead, resultRevision: secondHead});
  const state = await inspectSuiteStore({storePath});
  const firstSnapshot = state.targetHeads.get('first').snapshot;
  const secondSnapshot = state.targetHeads.get('second').snapshot;
  const definitions = [
    {targetId: 'first', workflowId: 'audit', snapshot: firstSnapshot},
    {targetId: 'first', workflowId: 'documentation', snapshot: firstSnapshot},
    {targetId: 'second', workflowId: 'audit', snapshot: secondSnapshot},
  ];
  for (const definition of definitions) {
    await registerSuiteClaim({storePath, claim: claim({
      claimId: 'current',
      workflowId: definition.workflowId,
      subject: {targetId: definition.targetId, snapshot: definition.snapshot},
      basis: {...claim().basis, supportingRun: null},
      dependencies: [{targetId: definition.targetId, sourceSnapshot: definition.snapshot, selectors: [{kind: 'glob', value: '**'}]}],
    })});
  }
  const verified = await inspectSuiteStore({storePath});
  assert.equal(verified.claimHeads.size, 3);
  for (const definition of definitions) {
    assert.ok(verified.claimHeads.has(claimIdentityKey({...definition, claimId: 'current'})));
  }
  const checkpoint = (await createStoredSuiteCheckpoint({storePath})).checkpoint;
  assert.deepEqual(checkpoint.claimHeads.map(({targetId, workflowId, claimId}) => `${targetId}/${workflowId}/${claimId}`), [
    'first/audit/current',
    'first/documentation/current',
    'second/audit/current',
  ]);
}));

test('previous claim digest must extend the current composite head at the same or later known snapshot', async () => withTemporaryDirectory(async (root) => {
  const target = join(root, 'target');
  const initial = await createRepository(target, {'README.md': 'one\n', 'src/value.mjs': 'one\n'});
  const storePath = join(root, 'suite');
  await registerCommittedTransition({storePath, targetId: 'target', repositoryPath: target, baselineRevision: initial, resultRevision: initial});
  let state = await inspectSuiteStore({storePath});
  const firstSnapshot = state.targetHeads.get('target').snapshot;
  const firstRecord = claim({
    claimId: 'quality', workflowId: 'audit', subject: {targetId: 'target', snapshot: firstSnapshot},
    dependencies: [{targetId: 'target', sourceSnapshot: firstSnapshot, selectors: [{kind: 'glob', value: 'src/**'}]}],
  });
  const first = await registerSuiteClaim({storePath, claim: firstRecord});
  const next = await commitFile(target, 'README.md', 'two\n', 'harmless');
  await registerCommittedTransition({storePath, targetId: 'target', repositoryPath: target, baselineRevision: initial, resultRevision: next});
  state = await inspectSuiteStore({storePath});
  const secondSnapshot = state.targetHeads.get('target').snapshot;
  const secondRecord = claim({
    claimId: 'quality', workflowId: 'audit', subject: {targetId: 'target', snapshot: secondSnapshot},
    dependencies: [{targetId: 'target', sourceSnapshot: secondSnapshot, selectors: [{kind: 'glob', value: 'src/**'}]}],
    previousClaimDigest: first.record.digest,
  });
  const second = await registerSuiteClaim({storePath, claim: secondRecord});
  const key = claimIdentityKey({targetId: 'target', workflowId: 'audit', claimId: 'quality'});
  assert.equal((await inspectSuiteStore({storePath})).claimHeads.get(key).claimDigest, second.record.digest);
  const beforeFailure = withoutMtime(await filesystemSnapshot(storePath));
  await assert.rejects(registerSuiteClaim({storePath, claim: {...secondRecord, basis: {...secondRecord.basis, authorityDigest: B}, previousClaimDigest: A}}), {code: 'store.claim-chain-invalid'});
  assert.deepEqual(withoutMtime(await filesystemSnapshot(storePath)), beforeFailure);
  await assert.rejects(registerSuiteClaim({storePath, claim: {
    ...firstRecord,
    basis: {...firstRecord.basis, authorityDigest: B},
    previousClaimDigest: second.record.digest,
  }}), {code: 'store.claim-snapshot-regression'});
  const objectNames = await readdir(join(storePath, 'objects'));
  assert.ok(objectNames.includes(first.record.digest.slice('sha256:'.length)));
  assert.ok(objectNames.includes(second.record.digest.slice('sha256:'.length)));
}));

test('checkpoint anchoring detects a later valid ledger head without signatures or keys', async () => withTemporaryDirectory(async (root) => {
  const target = join(root, 'target');
  const initial = await createRepository(target);
  const storePath = join(root, 'suite');
  await registerCommittedTransition({storePath, targetId: 'target', repositoryPath: target, baselineRevision: initial, resultRevision: initial});
  const anchored = await createStoredSuiteCheckpoint({storePath});
  const next = await commitFile(target, 'README.md', 'next\n', 'next');
  await registerCommittedTransition({storePath, targetId: 'target', repositoryPath: target, baselineRevision: initial, resultRevision: next});
  const current = await createStoredSuiteCheckpoint({storePath});
  assert.notEqual(current.digest, anchored.digest);
  assert.throws(() => verifyExpectedCheckpoint(current.checkpoint, anchored.digest), {code: 'checkpoint.digest-mismatch'});
  assert.equal(JSON.stringify(current).includes('publicKey'), false);
}));

test('stored expectations carry harmless local and cross-target advances, then invalidate on a matching dependency', async () => withTemporaryDirectory(async (root) => {
  const consumer = join(root, 'consumer');
  const base = join(root, 'base');
  const consumerInitial = await createRepository(consumer, {'docs/guide.md': 'one\n', 'src/code.mjs': 'one\n'});
  const baseInitial = await createRepository(base, {'README.md': 'one\n', 'src/shared.mjs': 'one\n'});
  const source = await createValidatedV1Run(root, consumer);
  const storePath = join(root, 'suite');
  await registerCommittedTransition({storePath, targetId: 'base', repositoryPath: base, baselineRevision: baseInitial, resultRevision: baseInitial});
  await registerCommittedTransition({storePath, targetId: 'consumer', repositoryPath: consumer, baselineRevision: consumerInitial, resultRevision: consumerInitial});
  await importOrchestratorV1Run({
    storePath,
    sourceStorePath: source.storePath,
    runId: source.runId,
    targetId: 'consumer',
    mappingAuthority: {
      format: 'proof-carrying-workflows.orchestrator-v1-import-authority', version: '2', id: 'mapping-2', targetId: 'consumer',
      sourceRunId: source.runId, sourceHeadDigest: source.summary.headEventDigest, targetSnapshot: source.summary.baselineSnapshot,
    },
  });
  const initialState = await inspectSuiteStore({storePath});
  const baseSnapshot = initialState.targetHeads.get('base').snapshot;
  const consumerSnapshot = initialState.targetHeads.get('consumer').snapshot;
  await registerSuiteClaim({storePath, claim: claim({
    subject: {targetId: 'consumer', snapshot: consumerSnapshot},
    basis: {...claim().basis, supportingRun: {targetId: 'consumer', runId: source.runId, headDigest: source.summary.headEventDigest}},
    dependencies: [
      {targetId: 'base', sourceSnapshot: baseSnapshot, selectors: [{kind: 'glob', value: 'src/**'}]},
      {targetId: 'consumer', sourceSnapshot: consumerSnapshot, selectors: [{kind: 'glob', value: 'src/**'}]},
    ],
  })});
  const baseHarmless = await commitFile(base, 'README.md', 'two\n', 'harmless base');
  await registerCommittedTransition({storePath, targetId: 'base', repositoryPath: base, baselineRevision: baseInitial, resultRevision: baseHarmless});
  const consumerHarmless = await commitFile(consumer, 'docs/guide.md', 'two\n', 'harmless consumer');
  await registerCommittedTransition({storePath, targetId: 'consumer', repositoryPath: consumer, baselineRevision: consumerInitial, resultRevision: consumerHarmless});
  assert.equal((await evaluateStoredExpectationSet({storePath, expectationSet: await storedExpectationSet(storePath)})).results[0].status, 'current');
  const baseBreaking = await commitFile(base, 'src/shared.mjs', 'two\n', 'breaking base');
  await registerCommittedTransition({storePath, targetId: 'base', repositoryPath: base, baselineRevision: baseHarmless, resultRevision: baseBreaking});
  const invalidated = await evaluateStoredExpectationSet({storePath, expectationSet: await storedExpectationSet(storePath)});
  assert.equal(invalidated.results[0].status, 'invalidated');
  assert.equal(invalidated.results[0].invalidations[0].relationship, 'cross-target');
}));
