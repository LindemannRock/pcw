/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir, mkdtemp, rename, rm, unlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

import {evaluate, stableStringify} from '@proof-carrying-workflows/kernel';
import {buildGitEnvironment} from '../src/git-runner.mjs';
import {captureGitTransition, GitAdapterError} from '../src/index.mjs';

const CLI_PATH = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const FIXTURE_IDENTITY = {
  GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_AUTHOR_NAME: 'Fixture Author',
  GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'Fixture Committer',
};

function fixtureEnvironment(overrides = {}) {
  const environment = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.toUpperCase().startsWith('GIT_')) {
      environment[key] = value;
    }
  }

  const nullDevice = process.platform === 'win32' ? 'NUL' : '/dev/null';

  return {
    ...environment,
    ...FIXTURE_IDENTITY,
    GIT_CONFIG_GLOBAL: nullDevice,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_SYSTEM: nullDevice,
    LANG: 'C',
    LC_ALL: 'C',
    ...overrides,
  };
}

function runProcess(command, argumentsList, {cwd, environment, input} = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, argumentsList, {
      cwd,
      env: environment ?? fixtureEnvironment(),
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const stdout = [];
    const stderr = [];

    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.on('error', reject);
    child.on('close', (code, signal) => {
      resolve({
        code,
        signal,
        stderr: Buffer.concat(stderr),
        stdout: Buffer.concat(stdout),
      });
    });

    if (input === undefined) {
      child.stdin.end();
    } else {
      child.stdin.end(input);
    }
  });
}

async function git(repositoryPath, argumentsList, options = {}) {
  const result = await runProcess(
    'git',
    ['--no-pager', '--no-optional-locks', '-C', repositoryPath, ...argumentsList],
    options,
  );
  if (result.code !== 0) {
    throw new Error(`Fixture Git command failed with exit ${result.code}.`);
  }

  return result.stdout;
}

async function withTemporaryDirectory(callback) {
  const directory = await mkdtemp(join(tmpdir(), 'proof-git-adapter-'));
  try {
    return await callback(directory);
  } finally {
    await rm(directory, {force: true, recursive: true});
  }
}

async function initializeRepository(directory, objectFormat = 'sha1') {
  await mkdir(directory, {recursive: true});
  const formatArguments = objectFormat === 'sha1' ? [] : [`--object-format=${objectFormat}`];
  const result = await runProcess(
    'git',
    ['init', '--quiet', '--initial-branch=main', ...formatArguments, directory],
  );
  if (result.code !== 0) {
    throw new Error(`Fixture repository initialization failed with exit ${result.code}.`);
  }
  return directory;
}

async function commitAll(repositoryPath, message = 'fixture') {
  await git(repositoryPath, ['add', '--all']);
  await git(repositoryPath, ['commit', '--quiet', '-m', message]);
  return revision(repositoryPath, 'HEAD');
}

async function revision(repositoryPath, value) {
  return (await git(repositoryPath, ['rev-parse', '--verify', value])).toString('utf8').trim();
}

async function writeFixture(repositoryPath, path, contents) {
  const target = join(repositoryPath, path);
  await mkdir(join(target, '..'), {recursive: true});
  await writeFile(target, contents);
}

async function createPlumbingCommit(repositoryPath, entryOrEntries, parentCommit) {
  const entries = Array.isArray(entryOrEntries) ? entryOrEntries : [entryOrEntries];
  const treeInput = Buffer.concat(entries.flatMap((entry) => [
    Buffer.from(`${entry.mode} ${entry.type} ${entry.objectId}\t`, 'ascii'),
    Buffer.isBuffer(entry.path) ? entry.path : Buffer.from(entry.path, 'utf8'),
    Buffer.from([0]),
  ]));
  const treeObjectId = (
    await git(repositoryPath, ['mktree', '-z'], {input: treeInput})
  ).toString('ascii').trim();
  return (
    await git(repositoryPath, ['commit-tree', treeObjectId, '-p', parentCommit, '-m', 'plumbing fixture'])
  ).toString('ascii').trim();
}

function captureOptions(repositoryPath, baselineRevision, resultRevision) {
  return {baselineRevision, repositoryPath, resultRevision};
}

async function assertAdapterError(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof GitAdapterError);
    assert.equal(error.code, code);
    assert.deepEqual(Object.keys(error.toJSON()).sort(), ['code', 'message']);
    return true;
  });
}

test('builds a sanitized controlled Git environment on POSIX platforms', () => {
  const inheritedEnvironment = Object.freeze({
    GIT_DIR: '/sensitive/upper',
    Git_Work_Tree: '/sensitive/mixed',
    git_config_count: '9',
    PATH: '/command/path',
    PRODUCT_SETTING: 'preserved',
  });

  const environment = buildGitEnvironment(inheritedEnvironment, 'linux');

  assert.equal(environment.GIT_DIR, undefined);
  assert.equal(environment.Git_Work_Tree, undefined);
  assert.equal(environment.git_config_count, undefined);
  assert.equal(environment.PATH, '/command/path');
  assert.equal(environment.PRODUCT_SETTING, 'preserved');
  assert.equal(environment.GIT_CONFIG_GLOBAL, '/dev/null');
  assert.equal(environment.GIT_CONFIG_SYSTEM, '/dev/null');
  assert.equal(environment.GIT_TERMINAL_PROMPT, '0');
  assert.equal(environment.GIT_OPTIONAL_LOCKS, '0');
});

test('builds a sanitized controlled Git environment on Windows', () => {
  const inheritedEnvironment = Object.freeze({
    git_dir: 'C:\\sensitive\\lower',
    Git_Config_System: 'C:\\sensitive\\mixed',
    GIT_PROTOCOL_FROM_USER: '1',
    Path: 'C:\\command-path',
    PRODUCT_SETTING: 'preserved',
  });

  const environment = buildGitEnvironment(inheritedEnvironment, 'win32');

  assert.equal(environment.git_dir, undefined);
  assert.equal(environment.Git_Config_System, undefined);
  assert.equal(environment.Path, 'C:\\command-path');
  assert.equal(environment.PRODUCT_SETTING, 'preserved');
  assert.equal(environment.GIT_CONFIG_GLOBAL, 'NUL');
  assert.equal(environment.GIT_CONFIG_SYSTEM, 'NUL');
  assert.equal(environment.GIT_PROTOCOL_FROM_USER, '0');
  assert.equal(environment.GIT_ALLOW_PROTOCOL, '');
});

test('captures a complete sorted add, modify, and delete manifest', async () => {
  await withTemporaryDirectory(async (directory) => {
    const repositoryPath = await initializeRepository(join(directory, 'repository'));
    await writeFixture(repositoryPath, 'z-delete.txt', 'delete\n');
    await writeFixture(repositoryPath, 'm-modify.txt', 'before\n');
    const baseline = await commitAll(repositoryPath, 'baseline');

    await unlink(join(repositoryPath, 'z-delete.txt'));
    await writeFixture(repositoryPath, 'm-modify.txt', 'after\n');
    await writeFixture(repositoryPath, 'a-add.txt', 'add\n');
    const result = await commitAll(repositoryPath, 'result');
    const capture = await captureGitTransition(captureOptions(repositoryPath, baseline, result));

    assert.deepEqual(capture.changeSet.changes, [
      {action: 'add', path: 'a-add.txt'},
      {action: 'modify', path: 'm-modify.txt'},
      {action: 'delete', path: 'z-delete.txt'},
    ]);
    assert.deepEqual(capture.changeSet.evidence, []);
    assert.equal(capture.provider, 'git');
    assert.equal(capture.captureMode, 'committed-revisions');
    assert.equal(JSON.stringify(capture).includes(repositoryPath), false);
  });
});

test('repeated captures and stable JSON output are deterministic', async () => {
  await withTemporaryDirectory(async (directory) => {
    const repositoryPath = await initializeRepository(join(directory, 'repository'));
    await writeFixture(repositoryPath, 'b.txt', 'before\n');
    const baseline = await commitAll(repositoryPath, 'baseline');
    await writeFixture(repositoryPath, 'a.txt', 'added\n');
    await writeFixture(repositoryPath, 'b.txt', 'after\n');
    const result = await commitAll(repositoryPath, 'result');

    const first = await captureGitTransition(captureOptions(repositoryPath, baseline, result));
    const second = await captureGitTransition(captureOptions(repositoryPath, baseline, result));
    assert.deepEqual(second, first);
    assert.equal(stableStringify(second), stableStringify(first));
  });
});

test('normalizes a rename to delete plus add', async () => {
  await withTemporaryDirectory(async (directory) => {
    const repositoryPath = await initializeRepository(join(directory, 'repository'));
    await writeFixture(repositoryPath, 'before.txt', 'same\n');
    const baseline = await commitAll(repositoryPath, 'baseline');
    await rename(join(repositoryPath, 'before.txt'), join(repositoryPath, 'after.txt'));
    const result = await commitAll(repositoryPath, 'rename');

    const capture = await captureGitTransition(captureOptions(repositoryPath, baseline, result));
    assert.deepEqual(capture.changeSet.changes, [
      {action: 'add', path: 'after.txt'},
      {action: 'delete', path: 'before.txt'},
    ]);
  });
});

test('identical revisions produce equal snapshots and an empty manifest', async () => {
  await withTemporaryDirectory(async (directory) => {
    const repositoryPath = await initializeRepository(join(directory, 'repository'));
    await writeFixture(repositoryPath, 'file.txt', 'content\n');
    const commit = await commitAll(repositoryPath);

    const capture = await captureGitTransition(captureOptions(repositoryPath, commit, 'HEAD'));
    assert.equal(capture.repositoryState.baselineSnapshot, capture.repositoryState.resultSnapshot);
    assert.deepEqual(capture.changeSet.changes, []);
    assert.equal(capture.provenance.baseline.commitObjectId, capture.provenance.result.commitObjectId);
  });
});

test('distinct empty commits preserve commit provenance but share content identity', async () => {
  await withTemporaryDirectory(async (directory) => {
    const repositoryPath = await initializeRepository(join(directory, 'repository'));
    await writeFixture(repositoryPath, 'file.txt', 'content\n');
    const baseline = await commitAll(repositoryPath, 'baseline');
    await git(repositoryPath, ['commit', '--quiet', '--allow-empty', '-m', 'empty']);
    const result = await revision(repositoryPath, 'HEAD');

    const capture = await captureGitTransition(captureOptions(repositoryPath, baseline, result));
    assert.equal(capture.repositoryState.baselineSnapshot, capture.repositoryState.resultSnapshot);
    assert.deepEqual(capture.changeSet.changes, []);
    assert.notEqual(capture.provenance.baseline.commitObjectId, capture.provenance.result.commitObjectId);
    assert.equal(capture.provenance.baseline.treeObjectId, capture.provenance.result.treeObjectId);
  });
});

test('captures an executable-bit change as modify using Git object modes', async () => {
  await withTemporaryDirectory(async (directory) => {
    const repositoryPath = await initializeRepository(join(directory, 'repository'));
    await writeFixture(repositoryPath, 'script.sh', '#!/bin/sh\n');
    const baseline = await commitAll(repositoryPath, 'baseline');
    await git(repositoryPath, ['update-index', '--chmod=+x', 'script.sh']);
    await git(repositoryPath, ['commit', '--quiet', '-m', 'executable']);
    const result = await revision(repositoryPath, 'HEAD');

    const capture = await captureGitTransition(captureOptions(repositoryPath, baseline, result));
    assert.deepEqual(capture.changeSet.changes, [{action: 'modify', path: 'script.sh'}]);
  });
});

test('ignores dirty tracked and untracked working-tree content', async () => {
  await withTemporaryDirectory(async (directory) => {
    const repositoryPath = await initializeRepository(join(directory, 'repository'));
    await writeFixture(repositoryPath, 'tracked.txt', 'baseline\n');
    const baseline = await commitAll(repositoryPath, 'baseline');
    await writeFixture(repositoryPath, 'tracked.txt', 'committed result\n');
    const result = await commitAll(repositoryPath, 'result');
    const cleanCapture = await captureGitTransition(captureOptions(repositoryPath, baseline, result));

    await writeFixture(repositoryPath, 'tracked.txt', 'dirty\n');
    await writeFixture(repositoryPath, 'untracked.txt', 'untracked\n');
    const dirtyCapture = await captureGitTransition(captureOptions(repositoryPath, baseline, result));
    assert.deepEqual(dirtyCapture, cleanCapture);
  });
});

test('normal and bare repositories capture the same committed transition', async () => {
  await withTemporaryDirectory(async (directory) => {
    const repositoryPath = await initializeRepository(join(directory, 'repository'));
    await writeFixture(repositoryPath, 'file.txt', 'baseline\n');
    const baseline = await commitAll(repositoryPath, 'baseline');
    await writeFixture(repositoryPath, 'file.txt', 'result\n');
    const result = await commitAll(repositoryPath, 'result');
    const barePath = join(directory, 'bare.git');
    const cloneResult = await runProcess('git', ['clone', '--quiet', '--bare', repositoryPath, barePath]);
    assert.equal(cloneResult.code, 0);

    const normalCapture = await captureGitTransition(captureOptions(repositoryPath, baseline, result));
    const bareCapture = await captureGitTransition(captureOptions(barePath, baseline, result));
    assert.deepEqual(bareCapture, normalCapture);
  });
});

test('invalid repository and revision failures are generic and non-leaking', async () => {
  await withTemporaryDirectory(async (directory) => {
    const invalidRepository = join(directory, 'private-repository-name');
    const repositoryError = await captureGitTransition(
      captureOptions(invalidRepository, 'private-baseline', 'private-result'),
    ).catch((error) => error);
    assert.ok(repositoryError instanceof GitAdapterError);
    assert.equal(repositoryError.code, 'adapter.repository-unavailable');
    assert.doesNotMatch(JSON.stringify(repositoryError), /private/u);

    const repositoryPath = await initializeRepository(join(directory, 'repository'));
    await writeFixture(repositoryPath, 'file.txt', 'content\n');
    await commitAll(repositoryPath);
    const secretRevision = 'secret-ref-that-does-not-exist';
    const revisionError = await captureGitTransition(
      captureOptions(repositoryPath, secretRevision, 'HEAD'),
    ).catch((error) => error);
    assert.ok(revisionError instanceof GitAdapterError);
    assert.equal(revisionError.code, 'adapter.revision-unresolved');
    assert.doesNotMatch(JSON.stringify(revisionError), /secret|repository/u);
  });
});

test('option-like revisions cannot inject Git options', async () => {
  await withTemporaryDirectory(async (directory) => {
    const repositoryPath = await initializeRepository(join(directory, 'repository'));
    await writeFixture(repositoryPath, 'file.txt', 'content\n');
    await commitAll(repositoryPath);
    await assertAdapterError(
      captureGitTransition(captureOptions(repositoryPath, '--help', 'HEAD')),
      'adapter.revision-unresolved',
    );
  });
});

test('inherited Git repository variables cannot redirect capture', async () => {
  await withTemporaryDirectory(async (directory) => {
    const intendedPath = await initializeRepository(join(directory, 'intended'));
    await writeFixture(intendedPath, 'intended.txt', 'baseline\n');
    const baseline = await commitAll(intendedPath, 'baseline');
    await writeFixture(intendedPath, 'intended.txt', 'result\n');
    const result = await commitAll(intendedPath, 'result');
    const otherPath = await initializeRepository(join(directory, 'other'));
    await writeFixture(otherPath, 'other.txt', 'other\n');
    await commitAll(otherPath, 'other');
    const expected = await captureGitTransition(captureOptions(intendedPath, baseline, result));

    const originalGitDir = process.env.GIT_DIR;
    const originalGitWorkTree = process.env.GIT_WORK_TREE;
    process.env.GIT_DIR = join(otherPath, '.git');
    process.env.GIT_WORK_TREE = otherPath;
    try {
      const capture = await captureGitTransition(captureOptions(intendedPath, baseline, result));
      assert.deepEqual(capture, expected);
    } finally {
      if (originalGitDir === undefined) {
        delete process.env.GIT_DIR;
      } else {
        process.env.GIT_DIR = originalGitDir;
      }
      if (originalGitWorkTree === undefined) {
        delete process.env.GIT_WORK_TREE;
      } else {
        process.env.GIT_WORK_TREE = originalGitWorkTree;
      }
    }
  });
});

test('rejects a symbolic-link tree entry constructed with Git plumbing', async () => {
  await withTemporaryDirectory(async (directory) => {
    const repositoryPath = await initializeRepository(join(directory, 'repository'));
    await writeFixture(repositoryPath, 'file.txt', 'baseline\n');
    const baseline = await commitAll(repositoryPath, 'baseline');
    const blob = (await git(repositoryPath, ['hash-object', '-w', '--stdin'], {input: Buffer.from('target')}))
      .toString('ascii')
      .trim();
    const result = await createPlumbingCommit(
      repositoryPath,
      {mode: '120000', objectId: blob, path: 'link', type: 'blob'},
      baseline,
    );

    await assertAdapterError(
      captureGitTransition(captureOptions(repositoryPath, baseline, result)),
      'adapter.entry-symlink',
    );
  });
});

test('rejects a gitlink tree entry constructed with Git plumbing', async () => {
  await withTemporaryDirectory(async (directory) => {
    const repositoryPath = await initializeRepository(join(directory, 'repository'));
    await writeFixture(repositoryPath, 'file.txt', 'baseline\n');
    const baseline = await commitAll(repositoryPath, 'baseline');
    const result = await createPlumbingCommit(
      repositoryPath,
      {mode: '160000', objectId: baseline, path: 'submodule', type: 'commit'},
      baseline,
    );

    await assertAdapterError(
      captureGitTransition(captureOptions(repositoryPath, baseline, result)),
      'adapter.entry-gitlink',
    );
  });
});

test('rejects a file-to-directory type change', async () => {
  await withTemporaryDirectory(async (directory) => {
    const repositoryPath = await initializeRepository(join(directory, 'repository'));
    await writeFixture(repositoryPath, 'node', 'file\n');
    const baseline = await commitAll(repositoryPath, 'baseline');
    await unlink(join(repositoryPath, 'node'));
    await mkdir(join(repositoryPath, 'node'));
    await writeFixture(repositoryPath, 'node/child.txt', 'child\n');
    const result = await commitAll(repositoryPath, 'type change');

    await assertAdapterError(
      captureGitTransition(captureOptions(repositoryPath, baseline, result)),
      'adapter.change-type',
    );
  });
});

test('accepts literal wildcard characters in committed paths and emits them unchanged deterministically', async () => {
  await withTemporaryDirectory(async (directory) => {
    const repositoryPath = await initializeRepository(join(directory, 'repository'));
    await writeFixture(repositoryPath, 'good.txt', 'baseline\n');
    const baseline = await commitAll(repositoryPath, 'baseline');
    const blob = (await git(repositoryPath, ['hash-object', '-w', '--stdin'], {input: Buffer.from('data')}))
      .toString('ascii')
      .trim();
    const result = await createPlumbingCommit(repositoryPath, [
      {mode: '100644', objectId: blob, path: 'literal*.txt', type: 'blob'},
      {mode: '100644', objectId: blob, path: 'literal?.txt', type: 'blob'},
    ], baseline);

    const first = await captureGitTransition(captureOptions(repositoryPath, baseline, result));
    const second = await captureGitTransition(captureOptions(repositoryPath, baseline, result));
    assert.deepEqual(first.changeSet.changes, [
      {action: 'delete', path: 'good.txt'},
      {action: 'add', path: 'literal*.txt'},
      {action: 'add', path: 'literal?.txt'},
    ]);
    assert.equal(stableStringify(first), stableStringify(second));
  });
});

test('rejects a still-invalid portable path constructed with Git plumbing', async () => {
  await withTemporaryDirectory(async (directory) => {
    const repositoryPath = await initializeRepository(join(directory, 'repository'));
    await writeFixture(repositoryPath, 'good.txt', 'baseline\n');
    const baseline = await commitAll(repositoryPath, 'baseline');
    const blob = (await git(repositoryPath, ['hash-object', '-w', '--stdin'], {input: Buffer.from('data')}))
      .toString('ascii')
      .trim();
    const result = await createPlumbingCommit(
      repositoryPath,
      {mode: '100644', objectId: blob, path: 'bad\\path.txt', type: 'blob'},
      baseline,
    );

    await assertAdapterError(
      captureGitTransition(captureOptions(repositoryPath, baseline, result)),
      'adapter.path-invalid',
    );
  });
});

test('rejects a non-UTF-8 path constructed with Git plumbing', async () => {
  await withTemporaryDirectory(async (directory) => {
    const repositoryPath = await initializeRepository(join(directory, 'repository'));
    await writeFixture(repositoryPath, 'file.txt', 'baseline\n');
    const baseline = await commitAll(repositoryPath, 'baseline');
    const blob = (await git(repositoryPath, ['hash-object', '-w', '--stdin'], {input: Buffer.from('data')}))
      .toString('ascii')
      .trim();
    const result = await createPlumbingCommit(
      repositoryPath,
      {mode: '100644', objectId: blob, path: Buffer.from([0x62, 0x61, 0x64, 0xff]), type: 'blob'},
      baseline,
    );

    await assertAdapterError(
      captureGitTransition(captureOptions(repositoryPath, baseline, result)),
      'adapter.path-encoding',
    );
  });
});

test('supports SHA-256 repositories with format-sized object identifiers', async () => {
  await withTemporaryDirectory(async (directory) => {
    const repositoryPath = await initializeRepository(join(directory, 'repository'), 'sha256');
    await writeFixture(repositoryPath, 'file.txt', 'baseline\n');
    const baseline = await commitAll(repositoryPath, 'baseline');
    await writeFixture(repositoryPath, 'file.txt', 'result\n');
    const result = await commitAll(repositoryPath, 'result');
    const capture = await captureGitTransition(captureOptions(repositoryPath, baseline, result));

    assert.equal(capture.provenance.objectFormat, 'sha256');
    assert.match(capture.repositoryState.baselineSnapshot, /^git-tree:sha256:[0-9a-f]{64}$/u);
    assert.equal(capture.provenance.baseline.commitObjectId.length, 64);
    assert.equal(capture.provenance.result.treeObjectId.length, 64);
  });
});

test('CLI writes only JSON and uses exit 0 on success', async () => {
  await withTemporaryDirectory(async (directory) => {
    const repositoryPath = await initializeRepository(join(directory, 'repository'));
    await writeFixture(repositoryPath, 'file.txt', 'baseline\n');
    const baseline = await commitAll(repositoryPath, 'baseline');
    await writeFixture(repositoryPath, 'file.txt', 'result\n');
    const result = await commitAll(repositoryPath, 'result');
    const execution = await runProcess(process.execPath, [
      CLI_PATH,
      '--repository',
      repositoryPath,
      '--baseline',
      baseline,
      '--result',
      result,
    ]);

    assert.equal(execution.code, 0);
    assert.equal(execution.stderr.length, 0);
    const output = JSON.parse(execution.stdout.toString('utf8'));
    assert.equal(output.provider, 'git');
    assert.deepEqual(output.changeSet.changes, [{action: 'modify', path: 'file.txt'}]);
  });
});

test('CLI uses exit 2 and non-leaking JSON for invalid, missing, unknown, and duplicate input', async () => {
  const invocations = [
    ['--repository', '/private/missing', '--baseline', 'secret', '--result', 'secret'],
    ['--repository', 'only'],
    ['--unknown', 'secret', '--baseline', 'secret', '--result', 'secret'],
    ['--repository', 'one', '--repository', 'two', '--baseline', 'secret', '--result', 'secret'],
  ];

  for (const argumentsList of invocations) {
    const execution = await runProcess(process.execPath, [CLI_PATH, ...argumentsList]);
    assert.equal(execution.code, 2);
    assert.equal(execution.stderr.length, 0);
    const outputText = execution.stdout.toString('utf8');
    const output = JSON.parse(outputText);
    assert.equal(output.version, '1');
    assert.equal(typeof output.error.code, 'string');
    assert.doesNotMatch(outputText, /private|missing|secret|\/private/u);
  }
});

test('adapter envelope feeds the kernel with external authorization and empty claims', async () => {
  await withTemporaryDirectory(async (directory) => {
    const repositoryPath = await initializeRepository(join(directory, 'repository'));
    await writeFixture(repositoryPath, 'file.txt', 'baseline\n');
    const baseline = await commitAll(repositoryPath, 'baseline');
    await writeFixture(repositoryPath, 'file.txt', 'result\n');
    const result = await commitAll(repositoryPath, 'result');
    const capture = await captureGitTransition(captureOptions(repositoryPath, baseline, result));

    const evaluation = evaluate({
      repositoryState: capture.repositoryState,
      authorization: {
        version: '1',
        id: 'auth:external',
        baselineSnapshot: capture.repositoryState.baselineSnapshot,
        allowedPathSelectors: [{kind: 'glob', value: '**'}],
        deniedPathSelectors: [],
        allowedActions: ['modify'],
        requiredEvidence: [],
      },
      changeSet: capture.changeSet,
      claims: {version: '1', claims: []},
    });

    assert.equal(evaluation.decision, 'accept');
    assert.deepEqual(evaluation.violations, []);
  });
});
