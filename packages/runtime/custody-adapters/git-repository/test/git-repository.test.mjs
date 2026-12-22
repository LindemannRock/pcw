/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {access, lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {delimiter, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import test from 'node:test';
import {generateKeyPairSync, sign} from 'node:crypto';

import {keyIdFromPublicKey, publicKeyRecordFromKey} from '@proof-carrying-workflows/authenticated-provenance/keys';
import {computeSuiteCheckpointTrustPolicyDigest} from '@proof-carrying-workflows/suite-checkpoint-anchor/contracts';
import {computeSuitePublicCheckpointTrustPolicyDigest} from '@proof-carrying-workflows/suite-checkpoint-anchor/public-contracts-v2';
import {createSuiteAnchorPublication} from '@proof-carrying-workflows/suite-anchor-custody/publication';
import {computeSuiteAnchorPublicationDigest} from '@proof-carrying-workflows/suite-anchor-custody/contracts';
import {createSuitePublicAnchorPublication} from '@proof-carrying-workflows/suite-anchor-custody/public-publication-v2';
import {computeSuitePublicAnchorPublicationDigest} from '@proof-carrying-workflows/suite-anchor-custody/public-contracts-v2';
import {createStoreManifest} from '@proof-carrying-workflows/suite-store/contracts';
import {buildSuiteCheckpoint} from '@proof-carrying-workflows/suite-store/evaluation';
import {stableStringify} from '@proof-carrying-workflows/kernel';

import {publishSuiteAnchorToGit} from '../src/publication.mjs';

const execFileAsync = promisify(execFile);
const SAFE_ENV = {
  LANG: 'C',
  LC_ALL: 'C',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'PCW Test',
  GIT_AUTHOR_EMAIL: 'pcw-test@example.invalid',
  GIT_COMMITTER_NAME: 'PCW Test',
  GIT_COMMITTER_EMAIL: 'pcw-test@example.invalid',
};

async function findGit() {
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    if (directory.length === 0) continue;
    const candidate = resolve(directory, 'git');
    try {
      await access(candidate);
      return realpath(candidate);
    } catch {}
  }
  throw new Error('git unavailable');
}

async function git(gitExecutable, argumentsList, cwd) {
  const result = await execFileAsync(gitExecutable, argumentsList, {
    cwd,
    encoding: 'buffer',
    env: SAFE_ENV,
    maxBuffer: 4 * 1024 * 1024,
  });
  return Buffer.from(result.stdout);
}

async function gitResult(gitExecutable, argumentsList, environment) {
  try {
    const result = await execFileAsync(gitExecutable, argumentsList, {
      encoding: 'buffer',
      env: environment,
      maxBuffer: 4 * 1024 * 1024,
    });
    return {code: 0, stdout: Buffer.from(result.stdout), stderr: Buffer.from(result.stderr)};
  } catch (error) {
    return {
      code: Number.isSafeInteger(error.code) ? error.code : 127,
      stdout: Buffer.isBuffer(error.stdout) ? Buffer.from(error.stdout) : Buffer.alloc(0),
      stderr: Buffer.isBuffer(error.stderr) ? Buffer.from(error.stderr) : Buffer.alloc(0),
    };
  }
}

async function withFixture(callback) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-git-custody.')));
  const local = join(root, 'local');
  const remote = join(root, 'remote.git');
  const gitExecutable = await findGit();
  try {
    await git(gitExecutable, ['init', '--quiet', '--initial-branch=pcw-suite-anchor', local], root);
    await git(gitExecutable, ['init', '--quiet', '--bare', remote], root);
    const keys = generateKeyPairSync('ed25519');
    const trustPolicy = {
      version: '1',
      format: 'proof-carrying-workflows.suite-checkpoint-anchor-trust-policy',
      id: 'git-custody-test-policy',
      generation: 1,
      keys: [{
        keyId: keyIdFromPublicKey(keys.publicKey),
        algorithm: 'ed25519',
        publicKey: publicKeyRecordFromKey(keys.publicKey),
        roles: ['suite-store-checkpoint-anchor'],
        status: 'active',
      }],
    };
    const expectedTrustPolicyDigest = computeSuiteCheckpointTrustPolicyDigest(trustPolicy);
    const signer = async (preimage) => sign(null, preimage, keys.privateKey);
    const checkpoint = buildSuiteCheckpoint({
      manifest: createStoreManifest('git-custody-suite'),
      eventCount: 0,
      ledgerHeadDigest: null,
      targetHeads: new Map(),
      claimHeads: new Map(),
      runHeads: new Map(),
    });
    const first = await createSuiteAnchorPublication({
      version: '1',
      sequence: 1,
      expectedPreviousPublicationDigest: null,
      storeId: 'git-custody-suite',
      checkpoint: checkpoint.checkpoint,
      expectedCheckpointDigest: checkpoint.digest,
      trustPolicy,
      expectedTrustPolicyDigest,
      expectedSignerKeyId: keyIdFromPublicKey(keys.publicKey),
      signer,
    });
    const firstDigest = computeSuiteAnchorPublicationDigest(first);
    const second = await createSuiteAnchorPublication({
      version: '1',
      sequence: 2,
      expectedPreviousPublicationDigest: firstDigest,
      storeId: 'git-custody-suite',
      checkpoint: checkpoint.checkpoint,
      expectedCheckpointDigest: checkpoint.digest,
      trustPolicy,
      expectedTrustPolicyDigest,
      expectedSignerKeyId: keyIdFromPublicKey(keys.publicKey),
      signer,
    });
    await callback({
      root,
      local,
      remote,
      gitExecutable,
      trustPolicy,
      expectedTrustPolicyDigest,
      checkpoint,
      first,
      firstDigest,
      second,
      secondDigest: computeSuiteAnchorPublicationDigest(second),
    });
  } finally {
    await rm(root, {recursive: true, force: true});
  }
}

function request(fixture, publication, expectedPublicationDigest, expectedProviderHead) {
  return {
    version: '1',
    gitExecutable: fixture.gitExecutable,
    repositoryPath: fixture.local,
    remotePath: fixture.remote,
    publication,
    expectedPublicationDigest,
    expectedProviderHead,
    expectedCheckpointDigest: fixture.checkpoint.digest,
    trustPolicy: fixture.trustPolicy,
    expectedTrustPolicyDigest: fixture.expectedTrustPolicyDigest,
    expectedSequence: publication.sequence,
    expectedPreviousPublicationDigest: publication.previousPublicationDigest,
    policyContext: 'external-selection',
  };
}

test('local receive-pack does not launch detached maintenance during publication', async () => withFixture(async (fixture) => {
  const trace = join(fixture.root, 'push.trace');
  const executeGit = async ({gitExecutable, argumentsList, environment}) => {
    if (!argumentsList.includes('push')) {
      assert.equal(environment.GIT_CONFIG_GLOBAL, '/dev/null');
      return gitResult(gitExecutable, argumentsList, environment);
    }
    assert.equal(await readFile(environment.GIT_CONFIG_GLOBAL, 'utf8'), '[receive]\n    autoGC = false\n');
    return gitResult(gitExecutable, argumentsList, {...environment, GIT_TRACE2_EVENT: trace});
  };
  const before = await readFile(join(fixture.remote, 'config'));
  const result = await publishSuiteAnchorToGit(request(fixture, fixture.first, fixture.firstDigest, null), {executeGit});
  assert.equal(result.outcome, 'published');
  const events = (await readFile(trace, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const commands = events.filter(event => event.event === 'cmd_name').map(event => event.name);
  assert.ok(commands.includes('receive-pack'));
  assert.ok(!events.some(event => event.event === 'child_start' &&
    event.argv?.some(arg => arg === 'maintenance' || arg === 'gc')));
  assert.ok(!commands.includes('maintenance'));
  assert.ok(!commands.includes('gc'));
  assert.deepEqual(await readFile(join(fixture.remote, 'config')), before);
}));

test('a provider maintenance lock still blocks publication and is preserved', async () => withFixture(async (fixture) => {
  const lock = join(fixture.remote, 'objects', 'maintenance.lock');
  await writeFile(lock, 'busy\n', {flag: 'wx'});
  await assert.rejects(
    publishSuiteAnchorToGit(request(fixture, fixture.first, fixture.firstDigest, null)),
    {code: 'git-custody.repository-unsafe'},
  );
  assert.equal(await readFile(lock, 'utf8'), 'busy\n');
  assert.equal((await git(fixture.gitExecutable, ['--git-dir', fixture.remote, 'for-each-ref'], fixture.root)).length, 0);
}));

test('publishes genesis and successor by exact fast-forward and re-reads exact bare-repository bytes', async () => withFixture(async (fixture) => {
  const first = await publishSuiteAnchorToGit(request(fixture, fixture.first, fixture.firstDigest, null));
  assert.equal(first.outcome, 'published');
  assert.equal(first.providerScope, 'local-bare-repository');
  assert.equal(first.remoteDurability, 'not-asserted');
  assert.equal(first.rollbackResistance, 'not-asserted');
  const policyPath = `policies/${fixture.expectedTrustPolicyDigest.slice('sha256:'.length)}.json`;
  const storedPolicy = await git(
    fixture.gitExecutable,
    ['--git-dir', fixture.remote, 'show', `${first.publishedProviderHead}:${policyPath}`],
    fixture.root,
  );
  assert.equal(storedPolicy.toString('utf8'), `${stableStringify(fixture.trustPolicy)}\n`);
  const foreignHead = first.publishedProviderHead;
  await git(fixture.gitExecutable, ['--git-dir', fixture.remote, 'update-ref', 'refs/heads/foreign', foreignHead], fixture.root);

  const second = await publishSuiteAnchorToGit(request(fixture, fixture.second, fixture.secondDigest, foreignHead));
  assert.equal(second.outcome, 'published');
  assert.notEqual(second.publishedProviderHead, foreignHead);
  const preserved = (await git(fixture.gitExecutable, ['--git-dir', fixture.remote, 'rev-parse', 'refs/heads/foreign'], fixture.root)).toString('utf8').trim();
  assert.equal(preserved, foreignHead);
  assert.equal((await git(fixture.gitExecutable, ['-C', fixture.local, 'status', '--porcelain'], fixture.root)).length, 0);
}));

test('lost push response is confirmed by exact remote query and retry is idempotent', async () => withFixture(async (fixture) => {
  let lost = false;
  const executeGit = async ({gitExecutable, argumentsList, environment}) => {
    assert.equal('GIT_DIR' in environment, false);
    assert.equal('HOME' in environment, false);
    const result = await gitResult(gitExecutable, argumentsList, environment);
    if (!lost && argumentsList.includes('push')) {
      lost = true;
      return {code: 127, stdout: Buffer.alloc(0), stderr: Buffer.from('/private/lost-response')};
    }
    return result;
  };
  const first = await publishSuiteAnchorToGit(
    request(fixture, fixture.first, fixture.firstDigest, null),
    {executeGit},
  );
  assert.equal(first.outcome, 'published');
  assert.equal(first.recovery, 'none');
  assert.equal(JSON.stringify(first).includes('/private'), false);
  const again = await publishSuiteAnchorToGit(request(fixture, fixture.first, fixture.firstDigest, null));
  assert.equal(again.outcome, 'published');
  assert.equal(again.recovery, 'lost-response-confirmed');
  assert.equal(again.publishedProviderHead, first.publishedProviderHead);
}));

test('local commit before unavailable push is pending and exact recovery publishes it', async () => withFixture(async (fixture) => {
  const executeGit = async ({gitExecutable, argumentsList, environment}) => {
    if (argumentsList.includes('push')) return {code: 127, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0)};
    return gitResult(gitExecutable, argumentsList, environment);
  };
  const pending = await publishSuiteAnchorToGit(
    request(fixture, fixture.first, fixture.firstDigest, null),
    {executeGit},
  );
  assert.equal(pending.outcome, 'pending');
  const recovered = await publishSuiteAnchorToGit(request(fixture, fixture.first, fixture.firstDigest, null));
  assert.equal(recovered.outcome, 'published');
  assert.equal(recovered.recovery, 'local-pending');
}));

test('an ambiguous local commit response becomes exact pending state rather than destructive cleanup', async () => withFixture(async (fixture) => {
  let lostCommit = false;
  const executeGit = async ({gitExecutable, argumentsList, environment}) => {
    const result = await gitResult(gitExecutable, argumentsList, environment);
    if (!lostCommit && argumentsList.includes('commit')) {
      lostCommit = true;
      return {code: 127, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0)};
    }
    return result;
  };
  const pending = await publishSuiteAnchorToGit(
    request(fixture, fixture.first, fixture.firstDigest, null),
    {executeGit},
  );
  assert.equal(pending.outcome, 'pending');
  assert.equal(pending.recovery, 'local-pending');
  const recovered = await publishSuiteAnchorToGit(request(fixture, fixture.first, fixture.firstDigest, null));
  assert.equal(recovered.outcome, 'published');
  assert.equal(recovered.recovery, 'local-pending');
}));

test('exact challenge-owned pre-commit crash residue, including full policy bytes, resumes while foreign residue rejects', async () => withFixture(async (fixture) => {
  const digest = fixture.firstDigest.slice('sha256:'.length);
  const publicationPath = join(fixture.local, 'publications', `0000000000000001-${digest}.json`);
  await mkdir(join(fixture.local, 'publications'));
  await mkdir(join(fixture.local, 'policies'));
  await writeFile(publicationPath, `${stableStringify(fixture.first)}\n`);
  await writeFile(
    join(fixture.local, 'policies', `${fixture.expectedTrustPolicyDigest.slice('sha256:'.length)}.json`),
    `${stableStringify(fixture.trustPolicy)}\n`,
  );
  const recovered = await publishSuiteAnchorToGit(request(fixture, fixture.first, fixture.firstDigest, null));
  assert.equal(recovered.outcome, 'published');

  await writeFile(join(fixture.local, 'foreign.txt'), 'foreign\n');
  await assert.rejects(
    publishSuiteAnchorToGit(request(fixture, fixture.first, fixture.firstDigest, null)),
    {code: 'git-custody.repository-unsafe'},
  );
  assert.equal(await readFile(join(fixture.local, 'foreign.txt'), 'utf8'), 'foreign\n');
}));

test('remote movement produces divergence without merge, force, or local mutation', async () => withFixture(async (fixture) => {
  const first = await publishSuiteAnchorToGit(request(fixture, fixture.first, fixture.firstDigest, null));
  const localBefore = (await git(fixture.gitExecutable, ['-C', fixture.local, 'rev-parse', 'HEAD'], fixture.root)).toString('utf8').trim();
  const object = (await git(fixture.gitExecutable, ['--git-dir', fixture.remote, 'rev-parse', `${first.publishedProviderHead}^{tree}`], fixture.root)).toString('utf8').trim();
  const foreignCommit = (await git(fixture.gitExecutable, ['--git-dir', fixture.remote, 'commit-tree', object, '-p', first.publishedProviderHead, '-m', 'foreign'], fixture.root)).toString('utf8').trim();
  await git(fixture.gitExecutable, ['--git-dir', fixture.remote, 'update-ref', 'refs/heads/pcw-suite-anchor', foreignCommit], fixture.root);
  const result = await publishSuiteAnchorToGit(request(fixture, fixture.second, fixture.secondDigest, first.publishedProviderHead));
  assert.equal(result.outcome, 'diverged');
  assert.equal((await git(fixture.gitExecutable, ['-C', fixture.local, 'rev-parse', 'HEAD'], fixture.root)).toString('utf8').trim(), localBefore);
}));

test('poisoned Git environment cannot redirect publication into foreign state', async () => withFixture(async (fixture) => {
  const foreign = join(fixture.root, 'foreign');
  await git(fixture.gitExecutable, ['init', '--quiet', foreign], fixture.root);
  const sentinel = join(foreign, 'sentinel');
  await writeFile(sentinel, 'foreign\n');
  const poison = {
    GIT_DIR: join(foreign, '.git'),
    GIT_WORK_TREE: foreign,
    GIT_INDEX_FILE: join(foreign, 'index'),
    GIT_OBJECT_DIRECTORY: join(foreign, 'objects'),
    GIT_ALTERNATE_OBJECT_DIRECTORIES: join(foreign, 'alternates'),
    GIT_REPLACE_REF_BASE: 'refs/replace-poison',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.hooksPath',
    GIT_CONFIG_VALUE_0: foreign,
  };
  const old = new Map();
  for (const [key, value] of Object.entries(poison)) {
    old.set(key, process.env[key]);
    process.env[key] = value;
  }
  try {
    const result = await publishSuiteAnchorToGit(request(fixture, fixture.first, fixture.firstDigest, null));
    assert.equal(result.outcome, 'published');
  } finally {
    for (const [key, value] of old) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  assert.equal(await readFile(sentinel, 'utf8'), 'foreign\n');
  assert.equal((await git(fixture.gitExecutable, ['-C', foreign, 'status', '--porcelain'], fixture.root)).toString('utf8'), '?? sentinel\n');
}));

test('pre-existing changes, overlapping repositories, and symlink inputs reject before mutation', async () => withFixture(async (fixture) => {
  await writeFile(join(fixture.local, 'foreign.txt'), 'foreign\n');
  await assert.rejects(
    publishSuiteAnchorToGit(request(fixture, fixture.first, fixture.firstDigest, null)),
    {code: 'git-custody.repository-unsafe'},
  );
  assert.equal(await readFile(join(fixture.local, 'foreign.txt'), 'utf8'), 'foreign\n');
  await rm(join(fixture.local, 'foreign.txt'));

  const overlap = request(fixture, fixture.first, fixture.firstDigest, null);
  overlap.remotePath = fixture.local;
  await assert.rejects(publishSuiteAnchorToGit(overlap), {code: 'git-custody.repository-overlap'});

  const link = join(fixture.root, 'local-link');
  await symlink(fixture.local, link);
  const linked = request(fixture, fixture.first, fixture.firstDigest, null);
  linked.repositoryPath = link;
  await assert.rejects(publishSuiteAnchorToGit(linked), {code: 'git-custody.path-invalid'});
}));

test('repository-local URL rewrites, remote hooks, and missing predecessor state reject without fallback', async () => {
  await withFixture(async (fixture) => {
    await git(fixture.gitExecutable, ['-C', fixture.local, 'config', '--local', 'url.file:///private/foreign.insteadOf', fixture.remote], fixture.root);
    await assert.rejects(
      publishSuiteAnchorToGit(request(fixture, fixture.first, fixture.firstDigest, null)),
      {code: 'git-custody.repository-unsafe'},
    );
  });
  await withFixture(async (fixture) => {
    const hook = join(fixture.remote, 'hooks', 'pre-receive');
    await writeFile(hook, '#!/bin/sh\nexit 0\n', {mode: 0o700});
    await assert.rejects(
      publishSuiteAnchorToGit(request(fixture, fixture.first, fixture.firstDigest, null)),
      {code: 'git-custody.repository-unsafe'},
    );
  });
  await withFixture(async (fixture) => {
    const fakeHead = '0123456789abcdef0123456789abcdef01234567';
    const result = await publishSuiteAnchorToGit(
      request(fixture, fixture.second, fixture.secondDigest, fakeHead),
    );
    assert.equal(result.outcome, 'diverged');
    assert.equal((await git(fixture.gitExecutable, ['-C', fixture.local, 'status', '--porcelain'], fixture.root)).length, 0);
  });
});

test('symlinked Git index, ref, object, config, and bare-admin targets reject before touching foreign sentinels', async () => {
  const cases = [
    {admin: 'local', path: ['index'], targetKind: 'file'},
    {admin: 'local', path: ['refs', 'heads'], targetKind: 'directory'},
    {admin: 'local', path: ['objects'], targetKind: 'directory'},
    {admin: 'local', path: ['config'], targetKind: 'file'},
    {admin: 'remote', path: ['refs'], targetKind: 'directory'},
    {admin: 'remote', path: ['objects'], targetKind: 'directory'},
    {admin: 'remote', path: ['HEAD'], targetKind: 'file'},
  ];
  for (const [index, item] of cases.entries()) {
    await withFixture(async (fixture) => {
      const admin = item.admin === 'local' ? join(fixture.local, '.git') : fixture.remote;
      const entry = join(admin, ...item.path);
      const foreign = join(fixture.root, `foreign-${index}`);
      await rm(entry, {recursive: true, force: true});
      if (item.targetKind === 'directory') {
        await mkdir(foreign);
        await writeFile(join(foreign, 'sentinel'), `foreign-${index}\n`);
      } else {
        await writeFile(foreign, `foreign-${index}\n`);
      }
      await symlink(foreign, entry);
      await assert.rejects(
        publishSuiteAnchorToGit(request(fixture, fixture.first, fixture.firstDigest, null)),
        {code: 'git-custody.repository-unsafe'},
      );
      const sentinel = item.targetKind === 'directory' ? join(foreign, 'sentinel') : foreign;
      assert.equal(await readFile(sentinel, 'utf8'), `foreign-${index}\n`);
    });
  }
});

test('Git invocation is shell-free, defensively configured, and never requests merge or force', async () => withFixture(async (fixture) => {
  const calls = [];
  const executeGit = async ({gitExecutable, argumentsList, environment}) => {
    calls.push([...argumentsList]);
    assert.deepEqual(Object.keys(environment).sort(), [
      'GIT_AUTHOR_DATE',
      'GIT_AUTHOR_EMAIL',
      'GIT_AUTHOR_NAME',
      'GIT_COMMITTER_DATE',
      'GIT_COMMITTER_EMAIL',
      'GIT_COMMITTER_NAME',
      'GIT_CONFIG_GLOBAL',
      'GIT_CONFIG_NOSYSTEM',
      'GIT_CONFIG_SYSTEM',
      'GIT_OPTIONAL_LOCKS',
      'GIT_NO_REPLACE_OBJECTS',
      'GIT_PAGER',
      'GIT_TERMINAL_PROMPT',
      'LANG',
      'LC_ALL',
      'PAGER',
    ].sort());
    return gitResult(gitExecutable, argumentsList, environment);
  };
  const result = await publishSuiteAnchorToGit(
    request(fixture, fixture.first, fixture.firstDigest, null),
    {executeGit},
  );
  assert.equal(result.outcome, 'published');
  assert.ok(calls.length > 0);
  for (const argumentsList of calls) {
    assert.deepEqual(argumentsList.slice(0, 2), ['-c', 'core.hooksPath=/dev/null']);
    assert.ok(argumentsList.includes('gc.auto=0'));
    assert.ok(argumentsList.includes('maintenance.auto=false'));
    assert.equal(argumentsList.includes('--force'), false);
    assert.equal(argumentsList.includes('-f'), false);
    assert.equal(argumentsList.includes('merge'), false);
  }
}));

test('pre-commit failure restores exact clean state and distinguishes cleanup failure', async () => withFixture(async (fixture) => {
  const failCommit = async ({gitExecutable, argumentsList, environment}) => {
    if (argumentsList.includes('commit')) return {code: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0)};
    return gitResult(gitExecutable, argumentsList, environment);
  };
  const unavailable = await publishSuiteAnchorToGit(
    request(fixture, fixture.first, fixture.firstDigest, null),
    {executeGit: failCommit},
  );
  assert.equal(unavailable.outcome, 'unavailable');
  assert.equal((await git(fixture.gitExecutable, ['-C', fixture.local, 'status', '--porcelain'], fixture.root)).length, 0);
  await assert.rejects(lstat(join(fixture.local, 'publication-head.json')), {code: 'ENOENT'});
  await assert.rejects(lstat(join(fixture.local, 'policies')), {code: 'ENOENT'});

  const failCleanup = async ({gitExecutable, argumentsList, environment}) => {
    if (argumentsList.includes('commit') || argumentsList.includes('reset') || argumentsList.includes('rm')) {
      return {code: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0)};
    }
    return gitResult(gitExecutable, argumentsList, environment);
  };
  const cleanupFailed = await publishSuiteAnchorToGit(
    request(fixture, fixture.first, fixture.firstDigest, null),
    {executeGit: failCleanup},
  );
  assert.equal(cleanupFailed.outcome, 'cleanup-failed');
}));

test('publishes exact v2 compact public artifacts and fixes branch format at genesis', async () => withFixture(async (fixture) => {
  const keys = generateKeyPairSync('ed25519');
  const keyId = keyIdFromPublicKey(keys.publicKey);
  const notAfter = '2026-09-01T00:00:00Z';
  const trustPolicy = {
    version: '2',
    format: 'proof-carrying-workflows.suite-public-checkpoint-anchor-trust-policy',
    id: 'git-public-pilot-policy',
    generation: 1,
    keys: [{
      keyId,
      algorithm: 'ed25519',
      publicKey: publicKeyRecordFromKey(keys.publicKey),
      roles: ['suite-store-public-checkpoint-anchor'],
      status: 'active',
      purpose: 'non-production-pilot',
      notAfter,
    }],
  };
  const expectedTrustPolicyDigest = computeSuitePublicCheckpointTrustPolicyDigest(trustPolicy);
  const targetId = 'public-plugin-target';
  const checkpoint = buildSuiteCheckpoint({
    manifest: createStoreManifest('private-publication-store'),
    eventCount: 3,
    ledgerHeadDigest: `sha256:${'a'.repeat(64)}`,
    targetHeads: new Map([[targetId, {
      targetId,
      snapshot: 'private-snapshot',
      transitionDigest: `sha256:${'b'.repeat(64)}`,
    }]]),
    claimHeads: new Map([[`${targetId}\u0000release\u0000ready`, {
      targetId, workflowId: 'release', claimId: 'ready', claimDigest: `sha256:${'c'.repeat(64)}`,
    }]]),
    runHeads: new Map([[`${targetId}\u0000private-run`, {
      targetId, runId: 'private-run', runDigest: `sha256:${'d'.repeat(64)}`,
    }]]),
  });
  const publication = await createSuitePublicAnchorPublication({
    version: '2', sequence: 1, expectedPreviousPublicationDigest: null,
    storeId: 'private-publication-store', checkpoint: checkpoint.checkpoint,
    expectedCheckpointDigest: checkpoint.digest, trustPolicy, expectedTrustPolicyDigest,
    expectedSignerKeyId: keyId, expectedKeyPurpose: 'non-production-pilot',
    expectedKeyNotAfter: notAfter, evaluationTime: '2026-08-15T00:00:00Z',
    signer: async (preimage) => sign(null, preimage, keys.privateKey),
  });
  const publicationDigest = computeSuitePublicAnchorPublicationDigest(publication);
  const result = await publishSuiteAnchorToGit({
    version: '2', gitExecutable: fixture.gitExecutable, repositoryPath: fixture.local,
    remotePath: fixture.remote, publication, expectedPublicationDigest: publicationDigest,
    expectedProviderHead: null, expectedStoreCommitment: publication.storeCommitment,
    expectedCheckpointCommitment: publication.checkpointCommitment,
    storeId: 'private-publication-store', checkpoint: checkpoint.checkpoint,
    expectedCheckpointDigest: checkpoint.digest, trustPolicy, expectedTrustPolicyDigest,
    expectedKeyPurpose: 'non-production-pilot', expectedKeyNotAfter: notAfter,
    evaluationTime: '2026-08-15T00:00:00Z', expectedSequence: 1,
    expectedPreviousPublicationDigest: null, policyContext: 'external-selection',
  });
  assert.equal(result.outcome, 'published');
  const path = `publications/0000000000000001-${publicationDigest.slice('sha256:'.length)}.json`;
  const publicationBytes = await git(fixture.gitExecutable, [
    '--git-dir', fixture.remote, 'show', `pcw-suite-anchor:${path}`,
  ], fixture.root);
  const policyBytes = await git(fixture.gitExecutable, [
    '--git-dir', fixture.remote, 'show',
    `pcw-suite-anchor:policies/${expectedTrustPolicyDigest.slice('sha256:'.length)}.json`,
  ], fixture.root);
  const headBytes = await git(fixture.gitExecutable, [
    '--git-dir', fixture.remote, 'show', 'pcw-suite-anchor:publication-head.json',
  ], fixture.root);
  assert.equal(publicationBytes.toString('utf8'), `${stableStringify(publication)}\n`);
  assert.equal(policyBytes.toString('utf8'), `${stableStringify(trustPolicy)}\n`);
  assert.equal(JSON.parse(headBytes).version, '2');
  for (const hidden of [
    'private-publication-store', 'private-snapshot', 'private-run', 'public-plugin-target',
    'workflowId', 'claimId', 'runId', 'eventCount', 'headDigest',
  ]) assert.equal(publicationBytes.toString('utf8').includes(hidden), false, hidden);

  const mixed = await publishSuiteAnchorToGit(
    request(fixture, fixture.second, fixture.secondDigest, result.publishedProviderHead),
  );
  assert.equal(mixed.outcome, 'diverged');
}));

test('default and contract entries have no filesystem, process, network, or credential capability', async () => {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  for (const name of ['index.mjs', 'contracts.mjs']) {
    const source = await readFile(join(root, 'src', name), 'utf8');
    for (const forbidden of ['node:fs', 'node:child_process', 'node:http', 'node:https', 'node:net', './publication.mjs']) {
      assert.equal(source.includes(forbidden), false);
    }
  }
});
