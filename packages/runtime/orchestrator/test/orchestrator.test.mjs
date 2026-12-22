/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  readdir,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {captureGitWorktreeTransition} from '@proof-carrying-workflows/git-adapter';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {
  beginRun,
  computeAuthorityDigest,
  computeProfileDigest,
  inspectRun,
  inspectRunAuthorityReference,
  inspectRunResultReference,
  interruptRun,
  startRun,
  submitRun,
  validateAuthority,
  validateProfile,
  validateRun,
  verifyRunHistory,
  verifyStoredRun,
} from '../src/index.mjs';
import {digestBytes, digestRecord} from '../src/digests.mjs';
import {readReferencedObjects, readRun} from '../src/store-read.mjs';

const execFileAsync = promisify(execFile);
const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(packageRoot, 'src/cli.mjs');

function profile(overrides = {}) {
  return {
    format: 'proof-carrying-workflows.profile',
    version: '1',
    id: 'generic-repository',
    displayName: 'Generic repository work',
    workflows: [{id: 'review', displayName: 'Repository review'}],
    ...overrides,
  };
}

function authority(baselineSnapshot, profileValue = profile(), overrides = {}) {
  return {
    format: 'proof-carrying-workflows.run-authority',
    version: '1',
    id: 'authority-1',
    profileId: profileValue.id,
    profileDigest: computeProfileDigest(profileValue),
    workflowId: 'review',
    baselineSnapshot,
    domainAuthorityDigest: `sha256:${'a'.repeat(64)}`,
    ...overrides,
  };
}

async function git(cwd, args) {
  return execFileAsync('git', args, {cwd, encoding: 'utf8'});
}

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-orchestrator.')));
  const target = join(root, 'target');
  const store = join(root, 'store');
  await mkdir(target);
  await git(target, ['init', '--quiet']);
  await git(target, ['config', 'user.email', 'pcw@example.invalid']);
  await git(target, ['config', 'user.name', 'PCW Test']);
  await writeFile(join(target, 'README.md'), 'baseline\n');
  await git(target, ['add', 'README.md']);
  await git(target, ['commit', '--quiet', '-m', 'baseline']);
  const capture = await captureGitWorktreeTransition({repositoryPath: target, baselineRevision: 'HEAD'});
  const profileValue = profile();
  const authorityValue = authority(capture.repositoryState.resultSnapshot, profileValue);
  return {root, target, store, capture, profileValue, authorityValue};
}

async function withFixture(callback) {
  const value = await fixture();
  try { return await callback(value); } finally { await rm(value.root, {recursive: true, force: true}); }
}

async function start(value) {
  return startRun({
    profile: value.profileValue,
    workflowId: 'review',
    targetPath: value.target,
    authority: value.authorityValue,
    storePath: value.store,
  });
}

async function lifecycleToSubmitted(value, implementer = 'writer-1') {
  const started = await start(value);
  await beginRun({storePath: value.store, runId: started.runId, implementer});
  await submitRun({storePath: value.store, runId: started.runId, implementer, resultBytes: Buffer.from('result\n')});
  return started.runId;
}

async function tree(path) {
  const stats = await lstat(path).catch(() => null);
  if (stats === null) return null;
  if (stats.isFile()) return readFile(path, 'hex');
  const result = {};
  for (const name of (await readdir(path)).sort()) result[name] = await tree(join(path, name));
  return result;
}

async function storedText(path) {
  let result = '';
  for (const name of await readdir(path)) {
    const child = join(path, name);
    const stats = await lstat(child);
    if (stats.isDirectory()) result += await storedText(child);
    else if (stats.isFile()) result += await readFile(child, 'utf8');
  }
  return result;
}

async function filesystemSnapshot(path) {
  const stats = await lstat(path, {bigint: true}).catch(() => null);
  if (stats === null) return null;
  const common = {
    mode: Number(stats.mode),
    modifiedNanoseconds: stats.mtimeNs.toString(),
    size: stats.size.toString(),
  };
  if (stats.isSymbolicLink()) return {...common, kind: 'symlink', target: await readlink(path)};
  if (stats.isFile()) return {...common, kind: 'file', content: await readFile(path, 'hex')};
  if (!stats.isDirectory()) return {...common, kind: 'other'};
  const entries = {};
  for (const name of (await readdir(path)).sort()) entries[name] = await filesystemSnapshot(join(path, name));
  return {...common, kind: 'directory', entries};
}

test('profile validation is strict, canonical, and rejects executable-shaped additions', () => {
  const first = profile();
  const reordered = {workflows: first.workflows, displayName: first.displayName, id: first.id, version: first.version, format: first.format};
  assert.deepEqual(validateProfile(first), validateProfile(reordered));
  assert.equal(computeProfileDigest(first), computeProfileDigest(reordered));
  assert.throws(() => validateProfile({...first, command: 'npm test'}), {code: 'profile.invalid'});
  assert.throws(() => validateProfile({...first, workflows: [...first.workflows, first.workflows[0]]}), {code: 'profile.workflow-duplicate'});
});

test('target snapshot CLI exposes bounded read-only authority-preparation facts', async () => withFixture(async (value) => {
  const before = await tree(value.target);
  const result = await execFileAsync(process.execPath, [cli, 'target', 'snapshot', '--target', value.target, '--json'], {encoding: 'utf8'});
  assert.equal(result.stderr, '');
  assert.deepEqual(JSON.parse(result.stdout).result, {
    baselineSnapshot: value.capture.repositoryState.baselineSnapshot,
    changeCount: value.capture.changeSet.changes.length,
    snapshot: value.capture.repositoryState.resultSnapshot,
  });
  assert.deepEqual(await tree(value.target), before);
}));

test('target compare checks an explicit root and retained snapshot, not claim validity', async () => withFixture(async value => {
  const expected = value.capture.repositoryState.resultSnapshot;
  const invoke = (id, target = value.target, ...extra) => execFileAsync(process.execPath,
    [cli, 'target', 'compare', '--target', target, '--expected', id, '--json', ...extra]);
  const before = await tree(value.target);
  const first = await invoke(expected);
  assert.equal(first.stderr, '');
  assert.deepEqual(JSON.parse(first.stdout).result, {
    baselineSnapshot: expected, changeCount: 0, snapshot: expected, expected, matches: true,
  });
  assert.deepEqual(await tree(value.target), before);
  for (const id of ['invalid', expected + '\n', expected.toUpperCase(), expected.slice(0, -1)]) {
    await assert.rejects(invoke(id), e => e.code === 2 && JSON.parse(e.stdout).error.code === 'target.expected-invalid');
  }
  await assert.rejects(invoke(expected, value.target, '--expected', expected), {code: 2});
  const nested = join(value.target, 'nested');
  await mkdir(nested);
  await assert.rejects(invoke(expected, nested), e => e.code === 2 &&
    JSON.parse(e.stdout).error.code === 'adapter.worktree-root-required' && !e.stdout.includes(nested));
  const fresh = join(nested, 'untracked');
  await writeFile(fresh, 'not for output');
  async function different(changeCount) {
    let observed;
    await assert.rejects(invoke(expected), e => {
      assert.equal(e.code, 1);
      assert.equal(e.stderr, '');
      assert.ok(!e.stdout.includes('not for output') && !e.stdout.includes(value.root));
      const {ok, result} = JSON.parse(e.stdout);
      assert.equal(ok, true);
      assert.equal(result.matches, false);
      assert.equal(result.changeCount, changeCount);
      assert.notEqual(result.snapshot, expected);
      observed = result.snapshot;
      return true;
    });
    return observed;
  }
  const dirty = await different(1);
  assert.equal(JSON.parse((await invoke(dirty)).stdout).result.matches, true);
  await git(value.target, ['add', 'nested/untracked']);
  assert.equal(await different(1), dirty);
  await git(value.target, ['commit', '--quiet', '-m', 'new baseline']);
  const next = await different(0);
  assert.notEqual(next, dirty);
  await git(value.target, ['commit', '--quiet', '--allow-empty', '-m', 'same tree']);
  assert.equal(JSON.parse((await invoke(next)).stdout).result.matches, true);
}));

test('authority validation and digest are strict and canonical', () => {
  const value = authority('git-tree:sha1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  assert.equal(computeAuthorityDigest(value), computeAuthorityDigest({...value}));
  assert.throws(() => validateAuthority({...value, approved: true}), {code: 'authority.invalid'});
  assert.throws(() => validateAuthority({...value, profileDigest: 'sha256:no'}), {code: 'authority.profile-digest'});
});

test('start captures a coherent baseline without mutating source and stores no paths', async () => withFixture(async (value) => {
  const sourceBefore = await tree(value.target);
  const result = await start(value);
  assert.equal(result.state, 'externally-authorized');
  assert.deepEqual(await tree(value.target), sourceBefore);
  const serializedStore = await storedText(value.store);
  assert.equal(serializedStore.includes(value.root), false);
  assert.equal(serializedStore.includes(value.target), false);
  assert.equal(serializedStore.includes(value.store), false);
}));

test('baseline, workflow, and profile mismatches fail before a store is created', async () => withFixture(async (value) => {
  value.authorityValue = authority('git-tree:sha1:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  await assert.rejects(start(value), {code: 'run.baseline-mismatch'});
  assert.equal(await lstat(value.store).catch(() => null), null);
  value.authorityValue = authority(value.capture.repositoryState.resultSnapshot, value.profileValue, {workflowId: 'other'});
  await assert.rejects(start(value), {code: 'run.authority-mismatch'});
  assert.equal(await lstat(value.store).catch(() => null), null);
}));

test('store must be outside and non-overlapping with the target', async () => withFixture(async (value) => {
  value.store = join(value.target, '.proof');
  await assert.rejects(start(value), {code: 'run.store-overlaps-target'});
  value.store = value.root;
  await assert.rejects(start(value), {code: 'run.store-overlaps-target'});
}));

test('failed library and CLI start preserve malformed existing roots exactly', async () => withFixture(async (value) => {
  const cases = [];
  const extra = join(value.root, 'store-extra');
  await mkdir(extra);
  await writeFile(join(extra, 'rogue.txt'), 'owner data\n');
  cases.push(extra);

  const partial = join(value.root, 'store-partial');
  await mkdir(partial);
  await mkdir(join(partial, 'objects'));
  await writeFile(join(partial, 'objects', 'owner-file'), 'preserve');
  cases.push(partial);

  const symlinked = join(value.root, 'store-symlinked');
  await mkdir(symlinked);
  await mkdir(join(symlinked, 'objects'));
  await mkdir(join(symlinked, 'runs'));
  await mkdir(join(symlinked, 'locks'));
  await symlink(join(symlinked, 'objects'), join(symlinked, 'tmp'));
  cases.push(symlinked);

  const profileFile = join(value.root, 'start-profile.json');
  const authorityFile = join(value.root, 'start-authority.json');
  await writeFile(profileFile, stableStringify(value.profileValue));
  await writeFile(authorityFile, stableStringify(value.authorityValue));
  for (const storePath of cases) {
    const before = await filesystemSnapshot(storePath);
    await assert.rejects(startRun({
      profile: value.profileValue,
      workflowId: 'review',
      targetPath: value.target,
      authority: value.authorityValue,
      storePath,
    }));
    assert.deepEqual(await filesystemSnapshot(storePath), before);
    await assert.rejects(execFileAsync(process.execPath, [
      cli,
      'run',
      'start',
      '--profile', profileFile,
      '--workflow', 'review',
      '--target', value.target,
      '--authority', authorityFile,
      '--store', storePath,
      '--json',
    ]), (error) => {
      assert.equal(error.code, 2);
      assert.equal(error.stderr, '');
      assert.equal(JSON.parse(error.stdout).ok, false);
      return true;
    });
    assert.deepEqual(await filesystemSnapshot(storePath), before);
  }
}));

test('existing empty and complete valid stores initialize or reuse safely', async () => withFixture(async (value) => {
  await mkdir(value.store);
  const first = await start(value);
  assert.equal((await inspectRun({storePath: value.store, runId: first.runId})).state, 'externally-authorized');
  assert.equal((await verifyStoredRun({storePath: value.store, runId: first.runId})).state, 'externally-authorized');

  const secondAuthority = authority(value.capture.repositoryState.resultSnapshot, value.profileValue, {
    id: 'authority-2',
    domainAuthorityDigest: `sha256:${'b'.repeat(64)}`,
  });
  const second = await startRun({
    profile: value.profileValue,
    workflowId: 'review',
    targetPath: value.target,
    authority: secondAuthority,
    storePath: value.store,
  });
  assert.notEqual(second.runId, first.runId);
  assert.equal((await inspectRun({storePath: value.store, runId: second.runId})).state, 'externally-authorized');
  assert.equal((await verifyStoredRun({storePath: value.store, runId: second.runId})).state, 'externally-authorized');
}));

test('duplicate start rejects without unreferenced object, event, temp, or lock residue', async () => withFixture(async (value) => {
  const first = await start(value);
  const before = await tree(value.store);
  await assert.rejects(start(value), {code: 'run.already-exists'});
  assert.deepEqual(await tree(value.store), before);
  assert.deepEqual(await readdir(join(value.store, 'locks')), []);
  assert.deepEqual(await readdir(join(value.store, 'tmp')), []);
  assert.equal((await verifyStoredRun({storePath: value.store, runId: first.runId})).state, 'externally-authorized');
}));

test('store and input symlinks are rejected', async () => withFixture(async (value) => {
  const actualStore = join(value.root, 'actual-store');
  await mkdir(actualStore);
  await symlink(actualStore, value.store);
  await assert.rejects(start(value), {code: 'store.path-unsafe'});
  await unlink(value.store);
  const resultFile = join(value.root, 'result.txt');
  const resultLink = join(value.root, 'result-link.txt');
  await writeFile(resultFile, 'result');
  await symlink(resultFile, resultLink);
  const started = await start(value);
  await beginRun({storePath: value.store, runId: started.runId, implementer: 'writer-1'});
  await assert.rejects(execFileAsync(process.execPath, [cli, 'run', 'submit', '--store', value.store, '--run', started.runId, '--implementer', 'writer-1', '--result', resultLink, '--json']), (error) => error.code === 2 && JSON.parse(error.stdout).error.code === 'run.result-file-invalid');
}));

test('run identifiers reject traversal', async () => withFixture(async (value) => {
  await start(value);
  await assert.rejects(inspectRun({storePath: value.store, runId: '../objects'}), {code: 'run.id-invalid'});
}));

test('failed library and CLI inspection preserve empty and malformed stores exactly', async () => withFixture(async (value) => {
  const cases = [];
  const empty = join(value.root, 'empty-store');
  await mkdir(empty);
  cases.push(empty);

  const partial = join(value.root, 'partial-store');
  await mkdir(partial);
  await mkdir(join(partial, 'objects'));
  await writeFile(join(partial, 'objects', 'sentinel'), 'keep');
  cases.push(partial);

  const interrupted = join(value.root, 'interrupted-store');
  for (const path of [interrupted, ...['locks', 'objects', 'runs', 'tmp'].map((name) => join(interrupted, name))]) await mkdir(path);
  await writeFile(join(interrupted, 'tmp', 'unfinished'), 'partial');
  cases.push(interrupted);

  const unsafe = join(value.root, 'unsafe-store');
  await mkdir(unsafe);
  await mkdir(join(unsafe, 'locks'));
  await mkdir(join(unsafe, 'objects'));
  await mkdir(join(unsafe, 'runs'));
  await symlink(join(unsafe, 'objects'), join(unsafe, 'tmp'));
  cases.push(unsafe);

  for (const storePath of cases) {
    const before = await filesystemSnapshot(storePath);
    for (const operation of [inspectRun, verifyStoredRun]) {
      await assert.rejects(operation({storePath, runId: 'run-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'}));
      assert.deepEqual(await filesystemSnapshot(storePath), before);
    }
    for (const command of ['show', 'verify']) {
      await assert.rejects(execFileAsync(process.execPath, [cli, 'run', command, '--store', storePath, '--run', 'run-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '--json']), (error) => {
        assert.equal(error.code, 4);
        assert.equal(error.stderr, '');
        assert.equal(JSON.parse(error.stdout).ok, false);
        return true;
      });
      assert.deepEqual(await filesystemSnapshot(storePath), before);
    }
  }
}));

test('successful library and CLI show and verify preserve the complete store exactly', async () => withFixture(async (value) => {
  const started = await start(value);
  const before = await filesystemSnapshot(value.store);
  assert.equal((await inspectRun({storePath: value.store, runId: started.runId})).state, 'externally-authorized');
  assert.deepEqual(await filesystemSnapshot(value.store), before);
  assert.equal((await verifyStoredRun({storePath: value.store, runId: started.runId})).state, 'externally-authorized');
  assert.deepEqual(await filesystemSnapshot(value.store), before);
  for (const command of ['show', 'verify']) {
    const result = await execFileAsync(process.execPath, [cli, 'run', command, '--store', value.store, '--run', started.runId, '--json'], {encoding: 'utf8'});
    assert.equal(JSON.parse(result.stdout).result.state, 'externally-authorized');
    assert.deepEqual(await filesystemSnapshot(value.store), before);
  }
}));

test('the exact successful lifecycle binds result and validator report content', async () => withFixture(async (value) => {
  const runId = await lifecycleToSubmitted(value);
  const submitted = await inspectRun({storePath: value.store, runId});
  assert.equal(submitted.state, 'awaiting-validation');
  const authorityBytes = Buffer.from(stableStringify(value.authorityValue), 'utf8');
  assert.deepEqual(await inspectRunAuthorityReference({storePath: value.store, runId}), {
    digest: digestBytes(authorityBytes),
    size: authorityBytes.length,
  });
  assert.deepEqual(await inspectRunResultReference({storePath: value.store, runId}), {
    digest: digestBytes(Buffer.from('result\n')),
    size: Buffer.byteLength('result\n'),
  });
  const completed = await validateRun({storePath: value.store, runId, validator: 'coordinator-1', decision: 'valid', reportBytes: Buffer.from('verified result\n')});
  assert.equal(completed.state, 'validated');
  assert.equal(completed.decision, 'valid');
  assert.equal((await verifyStoredRun({storePath: value.store, runId})).resultDigest, submitted.resultDigest);
}));

test('an invalid external decision remains validation-rejected', async () => withFixture(async (value) => {
  const runId = await lifecycleToSubmitted(value);
  const result = await validateRun({storePath: value.store, runId, validator: 'reviewer-1', decision: 'invalid', reportBytes: Buffer.from('not valid')});
  assert.equal(result.state, 'validation-rejected');
  assert.equal((await inspectRun({storePath: value.store, runId})).decision, 'invalid');
}));

test('implementer and validator declarations must be distinct and implementer is stable', async () => withFixture(async (value) => {
  const started = await start(value);
  await beginRun({storePath: value.store, runId: started.runId, implementer: 'writer-1'});
  const before = await tree(value.store);
  await assert.rejects(submitRun({storePath: value.store, runId: started.runId, implementer: 'writer-2', resultBytes: Buffer.from('result')}), {code: 'run.implementer-mismatch'});
  assert.deepEqual(await tree(value.store), before);
  await submitRun({storePath: value.store, runId: started.runId, implementer: 'writer-1', resultBytes: Buffer.from('result')});
  await assert.rejects(validateRun({storePath: value.store, runId: started.runId, validator: 'writer-1', decision: 'valid', reportBytes: Buffer.from('report')}), {code: 'run.actor-separation'});
}));

test('invalid and duplicate transitions fail without changing event history', async () => withFixture(async (value) => {
  const started = await start(value);
  const before = await tree(value.store);
  await assert.rejects(submitRun({storePath: value.store, runId: started.runId, implementer: 'writer-1', resultBytes: Buffer.from('result')}), {code: 'run.transition-invalid'});
  assert.deepEqual(await tree(value.store), before);
  await beginRun({storePath: value.store, runId: started.runId, implementer: 'writer-1'});
  const began = await tree(value.store);
  await assert.rejects(beginRun({storePath: value.store, runId: started.runId, implementer: 'writer-1'}), {code: 'run.transition-invalid'});
  assert.deepEqual(await tree(value.store), began);
}));

test('concurrent duplicate transitions serialize to exactly one success', async () => withFixture(async (value) => {
  const started = await start(value);
  const outcomes = await Promise.allSettled([
    beginRun({storePath: value.store, runId: started.runId, implementer: 'writer-1'}),
    beginRun({storePath: value.store, runId: started.runId, implementer: 'writer-1'}),
  ]);
  assert.equal(outcomes.filter(({status}) => status === 'fulfilled').length, 1);
  assert.equal(outcomes.find(({status}) => status === 'rejected').reason.exitCode, 3);
  assert.equal((await inspectRun({storePath: value.store, runId: started.runId})).eventCount, 2);
}));

test('concurrent artifact submissions create one event and retain only its referenced content', async () => withFixture(async (value) => {
  const started = await start(value);
  await beginRun({storePath: value.store, runId: started.runId, implementer: 'writer-1'});
  const beforeObjects = new Set(await readdir(join(value.store, 'objects')));
  const outcomes = await Promise.allSettled([
    submitRun({storePath: value.store, runId: started.runId, implementer: 'writer-1', resultBytes: Buffer.from('result-a')}),
    submitRun({storePath: value.store, runId: started.runId, implementer: 'writer-1', resultBytes: Buffer.from('result-b')}),
  ]);
  assert.equal(outcomes.filter(({status}) => status === 'fulfilled').length, 1);
  assert.equal(outcomes.find(({status}) => status === 'rejected').reason.exitCode, 3);
  const afterObjects = new Set(await readdir(join(value.store, 'objects')));
  assert.equal([...afterObjects].filter((name) => !beforeObjects.has(name)).length, 1);
  assert.equal((await inspectRun({storePath: value.store, runId: started.runId})).eventCount, 3);
}));

test('interruption is terminal from every active state and reason is bounded', async () => {
  for (const targetState of ['externally-authorized', 'in-progress', 'awaiting-validation']) {
    await withFixture(async (value) => {
      const started = await start(value);
      if (targetState !== 'externally-authorized') await beginRun({storePath: value.store, runId: started.runId, implementer: 'writer-1'});
      if (targetState === 'awaiting-validation') await submitRun({storePath: value.store, runId: started.runId, implementer: 'writer-1', resultBytes: Buffer.from('result')});
      assert.equal((await interruptRun({storePath: value.store, runId: started.runId, actorId: 'coordinator-1', reason: 'Work stopped safely'})).state, 'interrupted');
      await assert.rejects(beginRun({storePath: value.store, runId: started.runId, implementer: 'writer-1'}), {code: 'run.transition-invalid'});
    });
  }
  await withFixture(async (value) => {
    const started = await start(value);
    await assert.rejects(interruptRun({storePath: value.store, runId: started.runId, actorId: 'owner', reason: 'x\nsecret'}), {code: 'run.reason-invalid'});
  });
});

test('missing and modified objects are detected offline', async () => withFixture(async (value) => {
  const runId = await lifecycleToSubmitted(value);
  const {events} = await readRun(value.store, runId);
  const digest = events.at(-1).payload.result.digest;
  const objectPath = join(value.store, 'objects', digest.slice(7));
  const original = await readFile(objectPath);
  await unlink(objectPath);
  await assert.rejects(verifyStoredRun({storePath: value.store, runId}), {code: 'run.object-missing'});
  await writeFile(objectPath, Buffer.from(original).fill(0x78));
  await assert.rejects(verifyStoredRun({storePath: value.store, runId}), {code: 'run.object-invalid'});
}));

test('offline verification succeeds after the target repository is removed', async () => withFixture(async (value) => {
  const runId = await lifecycleToSubmitted(value);
  await rm(value.target, {recursive: true, force: true});
  const result = await verifyStoredRun({storePath: value.store, runId});
  assert.equal(result.state, 'awaiting-validation');
}));

test('identical semantic inputs produce byte-identical portable histories in separate stores', async () => withFixture(async (value) => {
  const secondStore = join(value.root, 'store-two');
  const first = await start(value);
  const second = await startRun({
    profile: value.profileValue,
    workflowId: 'review',
    targetPath: value.target,
    authority: value.authorityValue,
    storePath: secondStore,
  });
  assert.equal(first.runId, second.runId);
  const firstEvents = await readRun(value.store, first.runId);
  const secondEvents = await readRun(secondStore, second.runId);
  assert.equal(stableStringify(firstEvents.events), stableStringify(secondEvents.events));
}));

test('event modification and noncanonical event bytes are detected', async () => withFixture(async (value) => {
  const started = await start(value);
  const runDirectory = join(value.store, 'runs', started.runId);
  const [name] = await readdir(runDirectory);
  const path = join(runDirectory, name);
  await chmod(path, 0o600);
  const event = JSON.parse(await readFile(path, 'utf8'));
  event.payload.workflowId = 'other';
  await writeFile(path, stableStringify(event));
  await assert.rejects(verifyStoredRun({storePath: value.store, runId: started.runId}), {code: 'run.event-tampered'});
}));

test('pure verification ties the run id to the initial payload and validates actors', async () => withFixture(async (value) => {
  const started = await start(value);
  const {events} = await readRun(value.store, started.runId);
  const objects = await readReferencedObjects(value.store, events);
  const relabeled = structuredClone(events);
  relabeled[0].runId = 'run-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  assert.throws(() => verifyRunHistory(relabeled, objects), {code: 'run.id-binding'});
  const invalidActor = structuredClone(events);
  const payload = {implementer: '../writer'};
  invalidActor.push({format: 'proof-carrying-workflows.run-event', version: '1', runId: started.runId, sequence: 1, previousEventDigest: digestRecord(invalidActor[0]), type: 'began', payload});
  assert.throws(() => verifyRunHistory(invalidActor, objects), {code: 'run.implementer-invalid'});
}));

test('pure verification rejects unknown event fields, invalid validators, and unsafe interruption reasons', async () => withFixture(async (value) => {
  const runId = await lifecycleToSubmitted(value);
  const stored = await readRun(value.store, runId);
  const objects = await readReferencedObjects(value.store, stored.events);
  const unknown = structuredClone(stored.events);
  unknown[0].extra = true;
  assert.throws(() => verifyRunHistory(unknown, objects), {code: 'run.event-invalid'});

  const invalidValidator = structuredClone(stored.events);
  invalidValidator.push({
    format: 'proof-carrying-workflows.run-event',
    version: '1',
    runId,
    sequence: 3,
    previousEventDigest: digestRecord(invalidValidator[2]),
    type: 'validated',
    payload: {
      decision: 'valid',
      report: {digest: `sha256:${'b'.repeat(64)}`, size: 1},
      resultDigest: invalidValidator[2].payload.result.digest,
      validator: '../reviewer',
    },
  });
  assert.throws(() => verifyRunHistory(invalidValidator, objects), {code: 'run.validator-invalid'});

  const interrupted = structuredClone(stored.events.slice(0, 2));
  interrupted.push({
    format: 'proof-carrying-workflows.run-event',
    version: '1',
    runId,
    sequence: 2,
    previousEventDigest: digestRecord(interrupted[1]),
    type: 'interrupted',
    payload: {actor: 'coordinator-1', reason: 'unsafe\nreason'},
  });
  assert.throws(() => verifyRunHistory(interrupted, objects), {code: 'run.reason-invalid'});
}));

test('offline baseline verification checks binding but does not replay the Git capture schema', async () => withFixture(async (value) => {
  const started = await start(value);
  const {events} = await readRun(value.store, started.runId);
  const objects = await readReferencedObjects(value.store, events);
  const authorityReference = events[0].payload.authority;
  const authorityBytes = objects.get(authorityReference.digest);
  const authorityValue = JSON.parse(authorityBytes);
  const replacementCapture = Buffer.from(stableStringify({repositoryState: {resultSnapshot: authorityValue.baselineSnapshot}, deliberatelyNotAFullAdapterEnvelope: true}));
  const replacementReference = {digest: digestBytes(replacementCapture), size: replacementCapture.length};
  const rewritten = structuredClone(events[0]);
  rewritten.payload.baselineCapture = replacementReference;
  rewritten.runId = `run-${digestRecord(rewritten.payload).slice(7, 47)}`;
  const replacementObjects = new Map(objects);
  replacementObjects.set(replacementReference.digest, replacementCapture);
  const result = verifyRunHistory([rewritten], replacementObjects);
  assert.equal(result.baselineSnapshot, authorityValue.baselineSnapshot);
}));

test('JSON and human CLI output are stable, concise, and path-free', async () => withFixture(async (value) => {
  const profileFile = join(value.root, 'profile.json');
  await writeFile(profileFile, stableStringify(value.profileValue));
  const jsonArgs = [cli, 'profile', 'validate', '--profile', profileFile, '--json'];
  const first = await execFileAsync(process.execPath, jsonArgs, {encoding: 'utf8'});
  const second = await execFileAsync(process.execPath, jsonArgs, {encoding: 'utf8'});
  assert.equal(first.stdout, second.stdout);
  assert.equal(first.stderr, '');
  assert.equal(JSON.parse(first.stdout).ok, true);
  const human = await execFileAsync(process.execPath, [cli, 'profile', 'validate', '--profile', profileFile], {encoding: 'utf8'});
  assert.match(human.stdout, /^Profile valid:/u);
  assert.equal(human.stdout.includes(value.root), false);
  const started = await start(value);
  const shown = await execFileAsync(process.execPath, [cli, 'run', 'show', '--store', value.store, '--run', started.runId], {encoding: 'utf8'});
  assert.match(shown.stdout, /State: externally-authorized/u);
  assert.equal(shown.stdout.includes(value.root), false);
}));

test('CLI invocation errors use stable exit and redacted output contracts', async () => {
  await assert.rejects(execFileAsync(process.execPath, [cli, 'run', 'show', '--store', '/private/example'], {encoding: 'utf8'}), (error) => {
    assert.equal(error.code, 2);
    assert.equal(error.stdout, '');
    assert.equal(error.stderr, 'pcw: cli.flag-required\n');
    return true;
  });
  await assert.rejects(execFileAsync(process.execPath, [cli, 'unknown', 'thing', '--json'], {encoding: 'utf8'}), (error) => {
    assert.equal(error.code, 2);
    assert.equal(error.stderr, '');
    assert.deepEqual(JSON.parse(error.stdout), {error: {code: 'cli.command'}, ok: false});
    return true;
  });
});

test('offline verifier and inspection modules have no repository, process, or network capability imports', async () => {
  const verificationSource = await readFile(join(packageRoot, 'src/verification.mjs'), 'utf8');
  const inspectionSource = await readFile(join(packageRoot, 'src/inspection.mjs'), 'utf8');
  const storeReadSource = await readFile(join(packageRoot, 'src/store-read.mjs'), 'utf8');
  for (const forbidden of ['git-adapter', 'node:child_process', 'node:http', 'node:https', 'node:net', 'node:dgram']) {
    assert.equal(`${verificationSource}\n${inspectionSource}\n${storeReadSource}`.includes(forbidden), false, forbidden);
  }
  assert.equal(verificationSource.includes('node:fs'), false);
  for (const writeCapability of ['mkdir', 'link', 'unlink', 'rename', 'writeFile', 'appendFile', 'rm', 'rmdir', 'truncate']) {
    assert.doesNotMatch(storeReadSource, new RegExp(`\\b${writeCapability}\\b`, 'u'));
    assert.doesNotMatch(inspectionSource, new RegExp(`\\b${writeCapability}\\b`, 'u'));
  }
  const cliSource = await readFile(join(packageRoot, 'src/cli.mjs'), 'utf8');
  assert.doesNotMatch(cliSource, /^import .*['"]\.\/lifecycle\.mjs['"];?$/mu);
  assert.doesNotMatch(cliSource, /^import .*['"]\.\/index\.mjs['"];?$/mu);
});
