/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {matchesPathSelector} from '@proof-carrying-workflows/kernel';
import {
  getSelfGovernanceScenarioPolicy,
  validateSelfGovernanceScenarioPolicy,
} from '../src/index.mjs';
import {runDisposableBaseFanoutScenario} from '../src/fanout.mjs';
import {buildScenarioGitEnvironment} from '../src/git-support.mjs';
import {runPcwSelfGovernanceScenario} from '../src/self-smoke.mjs';

const execFileAsync = promisify(execFile);
const FIXED_GIT_ENV = Object.freeze({
  GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z',
  GIT_AUTHOR_EMAIL: 'scenario@example.invalid',
  GIT_AUTHOR_NAME: 'PCW Scenario',
  GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
  GIT_COMMITTER_EMAIL: 'scenario@example.invalid',
  GIT_COMMITTER_NAME: 'PCW Scenario',
});
const EMPTY_DIGEST = `sha256:${'0'.repeat(64)}`;

async function git(repository, argumentsList, environment = {}) {
  return (await execFileAsync('git', ['-C', repository, ...argumentsList], {
    encoding: 'utf8',
    env: buildScenarioGitEnvironment({...FIXED_GIT_ENV, ...environment}),
  })).stdout.trim();
}

async function commitFiles(repository, files, message) {
  for (const [name, contents] of Object.entries(files)) {
    await mkdir(dirname(join(repository, name)), {recursive: true});
    await writeFile(join(repository, name), contents);
  }
  await git(repository, ['add', '--all']);
  await git(repository, ['commit', '--quiet', '-m', message], FIXED_GIT_ENV);
  return git(repository, ['rev-parse', 'HEAD']);
}

async function createSelfRepository(root) {
  const repository = join(root, 'target', 'pcw');
  const temporaryParent = join(root, 'stores');
  await mkdir(repository, {recursive: true});
  await mkdir(temporaryParent);
  await git(repository, ['init', '--quiet', '--initial-branch=main']);
  const baseline = await commitFiles(repository, {
    'package.json': '{"private":true}\n',
    'product/architecture.md': '# Architecture v1\n',
    'scripts/architecture-boundaries.test.mjs': 'export const architecture = 1;\n',
    'scripts/package-isolation.mjs': 'export const isolation = 1;\n',
    'specifications/catalog.json': '{"version":"1"}\n',
    'specifications/audit/workflow.md': '# Audit\n',
  }, 'baseline');
  await commitFiles(repository, {
    'package-lock.json': '{"lockfileVersion":3}\n',
    'package.json': '{"private":true,"workspaces":["packages/runtime/new-tier"]}\n',
    'packages/runtime/new-tier/package.json': '{"private":true}\n',
    'packages/runtime/new-tier/src/index.mjs': 'export const implementation = true;\n',
    'scripts/package-isolation.mjs': 'export const isolation = 2;\n',
  }, 'governance tier');
  const current = await commitFiles(repository, {'README.md': '# Fixture\n'}, 'current head');
  return {repository, temporaryParent, baseline, current};
}

async function createForeignRepository(root) {
  const repository = join(root, 'foreign');
  await mkdir(repository);
  await git(repository, ['init', '--quiet', '--initial-branch=main']);
  await commitFiles(repository, {'sentinel.txt': 'foreign sentinel\n'}, 'foreign initial');
  return repository;
}

async function gitStateSnapshot(repository) {
  return {
    head: await git(repository, ['rev-parse', 'HEAD']),
    status: await git(repository, ['status', '--porcelain=v1', '--untracked-files=all']),
    index: (await readFile(join(repository, '.git', 'index'))).toString('hex'),
    config: (await readFile(join(repository, '.git', 'config'))).toString('hex'),
  };
}

async function foreignRepositorySnapshot(repository) {
  return {...await gitStateSnapshot(repository), sentinel: await readFile(join(repository, 'sentinel.txt'), 'utf8')};
}

async function createUnreferencedCommit(repository, {parent} = {}) {
  const tree = await git(repository, ['write-tree']);
  const argumentsList = ['commit-tree', tree];
  if (parent !== undefined) argumentsList.push('-p', parent);
  argumentsList.push('-m', parent === undefined ? 'unrelated root' : 'descendant');
  return git(repository, argumentsList);
}

async function withPoisonedGitEnvironment(foreignRepository, callback) {
  const poison = {
    GIT_ALTERNATE_OBJECT_DIRECTORIES: join(foreignRepository, '.git', 'objects'),
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_GLOBAL: join(foreignRepository, '.git', 'config'),
    GIT_CONFIG_KEY_0: 'core.hooksPath',
    GIT_CONFIG_VALUE_0: foreignRepository,
    GIT_DIR: join(foreignRepository, '.git'),
    GIT_INDEX_FILE: join(foreignRepository, '.git', 'index'),
    GIT_OBJECT_DIRECTORY: join(foreignRepository, '.git', 'objects'),
    GIT_REPLACE_REF_BASE: 'refs/replace-poison',
    GIT_WORK_TREE: foreignRepository,
  };
  const original = new Map(Object.keys(poison).map((key) => [key, process.env[key]]));
  Object.assign(process.env, poison);
  try {
    return await callback();
  } finally {
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function withRoot(callback) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-governance-test.')));
  try {
    return await callback(root);
  } finally {
    await rm(root, {recursive: true, force: true});
  }
}

test('self policy is fixed, structured, and explicitly historical rather than domain authority', () => {
  const policy = getSelfGovernanceScenarioPolicy();
  assert.equal(policy.assertionMeaning, 'scenario-historical-fixture-only');
  assert.deepEqual(policy.assertions.map(({claimId}) => claimId), [
    'architecture-current',
    'package-boundaries-current',
    'test-baseline-current',
    'workflow-catalog-current',
  ]);
  assert.throws(() => validateSelfGovernanceScenarioPolicy({...policy, targetId: 'other'}), {
    code: 'scenario.policy-substituted',
  });
  assert.equal(Object.isFrozen(policy), true);
  assert.equal(Object.isFrozen(policy.assertions[0].selectors), true);
  const selectors = Object.fromEntries(policy.assertions.map((entry) => [entry.claimId, entry.selectors]));
  assert.equal(selectors['architecture-current'].some((selector) => matchesPathSelector(selector, 'packages/runtime/new-tier/package.json')), true);
  assert.equal(selectors['workflow-catalog-current'].some((selector) => matchesPathSelector(selector, 'specifications/audit/standards/new-rule.md')), true);
  assert.equal(selectors['test-baseline-current'].some((selector) => matchesPathSelector(selector, 'packages/runtime/new-tier/src/index.mjs')), true);
  assert.equal(selectors['test-baseline-current'].some((selector) => matchesPathSelector(selector, 'validation/scenarios/new-proof/src/run.mjs')), true);
});

test('PCW self mechanics are deterministic, private, complete, and leave only foreign files', async () => {
  await withRoot(async (root) => {
    const fixture = await createSelfRepository(root);
    const sentinel = join(fixture.temporaryParent, 'foreign-sentinel');
    await writeFile(sentinel, 'keep\n');
    const options = {
      repositoryPath: fixture.repository,
      baselineRevision: fixture.baseline,
      currentRevision: fixture.current,
      temporaryParent: fixture.temporaryParent,
    };
    const first = await runPcwSelfGovernanceScenario(options);
    const second = await runPcwSelfGovernanceScenario(options);
    assert.deepEqual(second, first);
    assert.equal(first.result, 'mechanics-proven');
    assert.equal(first.domainCurrentness, 'not-asserted');
    assert.equal(first.certification, 'not-issued');
    assert.equal(first.repository.unchanged, true);
    assert.equal(first.offlineVerification.targetAccessed, false);
    assert.equal(first.externalAnchor.durable, false);
    const results = new Map(first.historicalAssertions.evaluation.results.map((entry) => [entry.claimId, entry]));
    assert.deepEqual(Object.fromEntries([...results].map(([claimId, entry]) => [claimId, entry.status])), {
      'architecture-current': 'invalidated',
      'package-boundaries-current': 'invalidated',
      'test-baseline-current': 'invalidated',
      'workflow-catalog-current': 'current',
    });
    assert.equal(
      results.get('architecture-current').invalidations.some(({path}) => path === 'packages/runtime/new-tier/package.json'),
      true,
    );
    assert.equal(
      results.get('test-baseline-current').invalidations.some(({path}) => path === 'packages/runtime/new-tier/src/index.mjs'),
      true,
    );
    assert.deepEqual(results.get('workflow-catalog-current').invalidations, []);
    assert.equal(JSON.stringify(first).includes(root), false);
    assert.deepEqual(await readdir(fixture.temporaryParent), ['foreign-sentinel']);
    assert.equal(await readFile(sentinel, 'utf8'), 'keep\n');
  });
});

test('self smoke ignores inherited Git redirects and leaves the foreign repository byte-identical', async () => {
  await withRoot(async (root) => {
    const fixture = await createSelfRepository(root);
    const foreign = await createForeignRepository(root);
    const before = await foreignRepositorySnapshot(foreign);
    const report = await withPoisonedGitEnvironment(foreign, () => runPcwSelfGovernanceScenario({
      repositoryPath: fixture.repository,
      baselineRevision: fixture.baseline,
      currentRevision: fixture.current,
      temporaryParent: fixture.temporaryParent,
    }));
    assert.equal(report.result, 'mechanics-proven');
    assert.equal(report.repository.headCommit, fixture.current);
    assert.deepEqual(await foreignRepositorySnapshot(foreign), before);
  });
});

test('self mechanics reject wrong baseline/current selection before creating a store', async () => {
  await withRoot(async (root) => {
    const fixture = await createSelfRepository(root);
    await assert.rejects(runPcwSelfGovernanceScenario({
      repositoryPath: fixture.repository,
      baselineRevision: fixture.current,
      currentRevision: fixture.current,
      temporaryParent: fixture.temporaryParent,
    }), {code: 'scenario.transition-empty'});
    await assert.rejects(runPcwSelfGovernanceScenario({
      repositoryPath: fixture.repository,
      baselineRevision: fixture.baseline,
      currentRevision: await git(fixture.repository, ['rev-parse', 'HEAD~1']),
      temporaryParent: fixture.temporaryParent,
    }), {code: 'scenario.current-head-mismatch'});
    assert.deepEqual(await readdir(fixture.temporaryParent), []);
  });
});

test('unrelated and descendant baselines reject before store creation without target mutation or path disclosure', async () => {
  await withRoot(async (root) => {
    const fixture = await createSelfRepository(root);
    const unrelated = await createUnreferencedCommit(fixture.repository);
    const descendant = await createUnreferencedCommit(fixture.repository, {parent: fixture.current});
    const before = await gitStateSnapshot(fixture.repository);
    for (const baselineRevision of [unrelated, descendant]) {
      const error = await runPcwSelfGovernanceScenario({
        repositoryPath: fixture.repository,
        baselineRevision,
        currentRevision: fixture.current,
        temporaryParent: fixture.temporaryParent,
      }).catch((failure) => failure);
      assert.equal(error.code, 'scenario.baseline-not-ancestor');
      assert.equal(String(error).includes(root), false);
      assert.deepEqual(await readdir(fixture.temporaryParent), []);
      assert.deepEqual(await gitStateSnapshot(fixture.repository), before);
    }
  });
});

test('self mechanics reject a dirty target and never include its path in the error', async () => {
  await withRoot(async (root) => {
    const fixture = await createSelfRepository(root);
    await writeFile(join(fixture.repository, 'dirty.txt'), 'dirty\n');
    const error = await runPcwSelfGovernanceScenario({
      repositoryPath: fixture.repository,
      baselineRevision: fixture.baseline,
      currentRevision: fixture.current,
      temporaryParent: fixture.temporaryParent,
    }).catch((failure) => failure);
    assert.equal(error.code, 'scenario.target-dirty');
    assert.equal(String(error).includes(root), false);
    assert.deepEqual(await readdir(fixture.temporaryParent), []);
  });
});

test('mutation after committed capture fails closed and cleans only the owned store', async () => {
  await withRoot(async (root) => {
    const fixture = await createSelfRepository(root);
    const sentinel = join(fixture.temporaryParent, 'foreign-sentinel');
    await writeFile(sentinel, 'keep\n');
    await assert.rejects(runPcwSelfGovernanceScenario({
      repositoryPath: fixture.repository,
      baselineRevision: fixture.baseline,
      currentRevision: fixture.current,
      temporaryParent: fixture.temporaryParent,
      testHooks: {
        afterCurrentCapture: async ({repositoryPath}) => writeFile(join(repositoryPath, 'mutation.txt'), 'changed\n'),
      },
    }), {code: 'scenario.target-dirty'});
    assert.deepEqual(await readdir(fixture.temporaryParent), ['foreign-sentinel']);
    assert.equal(await readFile(sentinel, 'utf8'), 'keep\n');
  });
});

test('checkpoint and complete-expectation substitution fail before a mechanics result', async () => {
  await withRoot(async (root) => {
    const fixture = await createSelfRepository(root);
    await assert.rejects(runPcwSelfGovernanceScenario({
      repositoryPath: fixture.repository,
      baselineRevision: fixture.baseline,
      currentRevision: fixture.current,
      temporaryParent: fixture.temporaryParent,
      testHooks: {retainCheckpoint: ({phase, digest}) => phase === 'current' ? EMPTY_DIGEST : digest},
    }), {code: 'checkpoint.digest-mismatch'});
    await assert.rejects(runPcwSelfGovernanceScenario({
      repositoryPath: fixture.repository,
      baselineRevision: fixture.baseline,
      currentRevision: fixture.current,
      temporaryParent: fixture.temporaryParent,
      testHooks: {transformExpectationSet: (value) => ({...value, expectations: value.expectations.slice(1)})},
    }), {code: 'scenario.expectations-substituted'});
    assert.deepEqual(await readdir(fixture.temporaryParent), []);
  });
});

test('a common temporary ancestor is safe while target overlap rejects before mutation', async () => {
  await withRoot(async (root) => {
    const fixture = await createSelfRepository(root);
    const before = await git(fixture.repository, ['status', '--porcelain=v1', '--untracked-files=all']);
    const fromCommonAncestor = await runPcwSelfGovernanceScenario({
      repositoryPath: fixture.repository,
      baselineRevision: fixture.baseline,
      currentRevision: fixture.current,
      temporaryParent: root,
    });
    assert.equal(fromCommonAncestor.result, 'mechanics-proven');
    await assert.rejects(runPcwSelfGovernanceScenario({
      repositoryPath: fixture.repository,
      baselineRevision: fixture.baseline,
      currentRevision: fixture.current,
      temporaryParent: fixture.repository,
    }), {code: 'scenario.target-store-overlap'});
    assert.equal(await git(fixture.repository, ['status', '--porcelain=v1', '--untracked-files=all']), before);
  });
});

test('interruption removes the owned store and preserves foreign files', async () => {
  await withRoot(async (root) => {
    const fixture = await createSelfRepository(root);
    const sentinel = join(fixture.temporaryParent, 'foreign-sentinel');
    await writeFile(sentinel, 'keep\n');
    const controller = new AbortController();
    await assert.rejects(runPcwSelfGovernanceScenario({
      repositoryPath: fixture.repository,
      baselineRevision: fixture.baseline,
      currentRevision: fixture.current,
      temporaryParent: fixture.temporaryParent,
      signal: controller.signal,
      testHooks: {afterBaselineStored: async () => controller.abort()},
    }), {code: 'scenario.interrupted'});
    assert.deepEqual(await readdir(fixture.temporaryParent), ['foreign-sentinel']);
  });
});

test('Base fanout carries unrelated change then invalidates matching change after targets disappear', async () => {
  await withRoot(async (root) => {
    const temporaryParent = join(root, 'fanout');
    await mkdir(temporaryParent);
    const sentinel = join(temporaryParent, 'foreign-sentinel');
    await writeFile(sentinel, 'keep\n');
    let removed = false;
    const first = await runDisposableBaseFanoutScenario({
      temporaryParent,
      testHooks: {afterTargetsRemoved: async () => { removed = true; }},
    });
    const second = await runDisposableBaseFanoutScenario({temporaryParent});
    assert.deepEqual(second, first);
    assert.equal(removed, true);
    assert.equal(first.unrelated.evaluation.results[0].status, 'current');
    assert.equal(first.matching.evaluation.results[0].status, 'invalidated');
    assert.equal(first.matching.evaluation.results[0].invalidations[0].relationship, 'cross-target');
    assert.equal(first.consumer.unchanged, true);
    assert.equal(first.offlineVerification.targetsRemovedBeforeFinalEvaluation, true);
    assert.equal(first.externalAnchor.durable, false);
    assert.equal(JSON.stringify(first).includes(root), false);
    assert.deepEqual(await readdir(temporaryParent), ['foreign-sentinel']);
    assert.equal(await readFile(sentinel, 'utf8'), 'keep\n');
  });
});

test('Base fanout ignores inherited Git redirects and never changes a foreign repository', async () => {
  await withRoot(async (root) => {
    const temporaryParent = join(root, 'fanout');
    await mkdir(temporaryParent);
    const foreign = await createForeignRepository(root);
    const before = await foreignRepositorySnapshot(foreign);
    const report = await withPoisonedGitEnvironment(foreign, () => runDisposableBaseFanoutScenario({temporaryParent}));
    assert.equal(report.result, 'mechanics-proven');
    assert.equal(report.matching.evaluation.results[0].status, 'invalidated');
    assert.deepEqual(await foreignRepositorySnapshot(foreign), before);
    assert.deepEqual(await readdir(temporaryParent), []);
  });
});

test('Base fanout rejects retained-checkpoint substitution and cleans its complete owned fixture', async () => {
  await withRoot(async (root) => {
    const temporaryParent = join(root, 'fanout');
    await mkdir(temporaryParent);
    await assert.rejects(runDisposableBaseFanoutScenario({
      temporaryParent,
      testHooks: {retainCheckpoint: () => EMPTY_DIGEST},
    }), {code: 'checkpoint.digest-mismatch'});
    assert.deepEqual(await readdir(temporaryParent), []);
  });
});

test('default policy and offline entries preserve pure and read-only capability boundaries', async () => {
  const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  for (const name of ['src/index.mjs', 'src/policy.mjs', 'src/digests.mjs', 'src/errors.mjs']) {
    const source = await readFile(join(packageRoot, name), 'utf8');
    assert.equal(/node:(?:fs|child_process|net|http|https)/u.test(source), false, name);
    assert.equal(source.includes('/suite-store/inspection'), false, name);
    assert.equal(source.includes('/suite-store/store'), false, name);
    assert.equal(source.includes('/suite-store/observation'), false, name);
  }
  const offline = await readFile(join(packageRoot, 'src/offline.mjs'), 'utf8');
  assert.equal(offline.includes('@proof-carrying-workflows/suite-store/inspection'), true);
  for (const forbidden of ['/suite-store/store', '/suite-store/observation', 'node:child_process', 'node:net']) {
    assert.equal(offline.includes(forbidden), false, forbidden);
  }
});

test('the self-smoke CLI emits only a stable code when arguments are invalid', async () => {
  const cli = resolve(dirname(fileURLToPath(import.meta.url)), '../src/self-smoke-cli.mjs');
  const undisclosedPath = resolve('private-secret-fixture');
  const failure = await execFileAsync(process.execPath, [cli, '--repository', undisclosedPath], {
    encoding: 'utf8',
  }).catch((error) => error);
  assert.equal(failure.code, 3);
  assert.equal(failure.stdout, '');
  assert.deepEqual(JSON.parse(failure.stderr), {error: 'scenario.arguments-invalid'});
  assert.equal(failure.stderr.includes(undisclosedPath), false);
  await assert.rejects(access('/definitely-not-created-by-this-test'));
});
