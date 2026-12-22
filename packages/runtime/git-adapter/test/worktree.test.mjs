/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chmod, mkdir, mkdtemp, readFile, rename, rm, symlink, unlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

import {evaluate, stableStringify} from '@proof-carrying-workflows/kernel';
import {captureGitTransition, captureGitWorktreeTransition, GitAdapterError} from '../src/index.mjs';
import {captureGitWorktreeTransitionForTest} from '../src/worktree.mjs';

const CLI_PATH = fileURLToPath(new URL('../src/worktree-cli.mjs', import.meta.url));
const IDENTITY = {
  GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_AUTHOR_NAME: 'Fixture Author',
  GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'Fixture Committer',
};

function environment(overrides = {}) {
  const inherited = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.toUpperCase().startsWith('GIT_')) inherited[key] = value;
  }
  const nullDevice = process.platform === 'win32' ? 'NUL' : '/dev/null';
  return {
    ...inherited,
    ...IDENTITY,
    GIT_CONFIG_GLOBAL: nullDevice,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_SYSTEM: nullDevice,
    LANG: 'C',
    LC_ALL: 'C',
    ...overrides,
  };
}

function processResult(command, argumentsList, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, argumentsList, {
      cwd: options.cwd,
      env: options.environment ?? environment(),
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({
      code,
      stderr: Buffer.concat(stderr),
      stdout: Buffer.concat(stdout),
    }));
    child.stdin.end(options.input);
  });
}

async function git(repositoryPath, argumentsList, options = {}) {
  const result = await processResult(
    'git',
    ['--no-pager', '--no-optional-locks', '-C', repositoryPath, ...argumentsList],
    options,
  );
  if (result.code !== 0) throw new Error(`Fixture Git failed (${result.code}).`);
  return result.stdout;
}

async function temporary(callback) {
  const directory = await mkdtemp(join(tmpdir(), 'proof-worktree-'));
  try {
    return await callback(directory);
  } finally {
    await rm(directory, {force: true, recursive: true});
  }
}

async function repository(directory) {
  const repositoryPath = join(directory, 'repository');
  const initialized = await processResult('git', ['init', '--quiet', '--initial-branch=main', repositoryPath]);
  assert.equal(initialized.code, 0);
  return repositoryPath;
}

async function fixture(repositoryPath, path, contents) {
  const target = join(repositoryPath, path);
  await mkdir(join(target, '..'), {recursive: true});
  await writeFile(target, contents);
}

async function commit(repositoryPath, message = 'fixture') {
  await git(repositoryPath, ['add', '--all']);
  await git(repositoryPath, ['commit', '--quiet', '-m', message]);
  return (await git(repositoryPath, ['rev-parse', 'HEAD'])).toString('ascii').trim();
}

function options(repositoryPath, baselineRevision = 'HEAD') {
  return {repositoryPath, baselineRevision};
}

async function errorCode(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof GitAdapterError);
    assert.equal(error.code, code);
    return true;
  });
}

test('clean worktree reuses baseline snapshot with an empty manifest', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'file.txt', 'baseline\n');
    const baseline = await commit(path);
    const capture = await captureGitWorktreeTransition(options(path, baseline));
    assert.equal(capture.captureMode, 'working-tree');
    assert.equal(capture.repositoryState.resultSnapshot, capture.repositoryState.baselineSnapshot);
    assert.deepEqual(capture.changeSet.changes, []);
    assert.deepEqual(capture.provenance.result.detailedEntries, []);
  });
});

test('staged-only, unstaged-only, and staged-then-modified capture final bytes', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'file.txt', 'baseline\n');
    const baseline = await commit(path);
    await fixture(path, 'file.txt', 'staged\n');
    await git(path, ['add', 'file.txt']);
    const staged = await captureGitWorktreeTransition(options(path, baseline));
    await git(path, ['reset', '--quiet', 'HEAD', '--', 'file.txt']);
    const unstaged = await captureGitWorktreeTransition(options(path, baseline));
    assert.equal(staged.repositoryState.resultSnapshot, unstaged.repositoryState.resultSnapshot);

    await git(path, ['add', 'file.txt']);
    await fixture(path, 'file.txt', 'final\n');
    const combined = await captureGitWorktreeTransition(options(path, baseline));
    const finalDigest = combined.provenance.result.detailedEntries[0].contentDigest;
    assert.notEqual(combined.repositoryState.resultSnapshot, staged.repositoryState.resultSnapshot);
    assert.match(finalDigest, /^sha256:[0-9a-f]{64}$/u);
    assert.deepEqual(combined.changeSet.changes, [{action: 'modify', path: 'file.txt'}]);
  });
});

test('captures sorted add, modify, and delete with untracked nonignored files', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, '.gitignore', 'ignored.txt\n');
    await fixture(path, 'modify.txt', 'before\n');
    await fixture(path, 'delete.txt', 'delete\n');
    const baseline = await commit(path);
    await fixture(path, 'modify.txt', 'after\n');
    await unlink(join(path, 'delete.txt'));
    await fixture(path, 'add.txt', 'add\n');
    await fixture(path, 'ignored.txt', 'ignored\n');
    const capture = await captureGitWorktreeTransition(options(path, baseline));
    assert.deepEqual(capture.changeSet.changes, [
      {action: 'add', path: 'add.txt'},
      {action: 'delete', path: 'delete.txt'},
      {action: 'modify', path: 'modify.txt'},
    ]);
  });
});

test('rename is delete plus add', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'before.txt', 'same\n');
    const baseline = await commit(path);
    await rename(join(path, 'before.txt'), join(path, 'after.txt'));
    const capture = await captureGitWorktreeTransition(options(path, baseline));
    assert.deepEqual(capture.changeSet.changes, [
      {action: 'add', path: 'after.txt'},
      {action: 'delete', path: 'before.txt'},
    ]);
  });
});

test('result identity is deterministic and independent of staging layout', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'file.txt', 'baseline\n');
    const baseline = await commit(path);
    await fixture(path, 'file.txt', 'result\n');
    const unstaged = await captureGitWorktreeTransition(options(path, baseline));
    const repeated = await captureGitWorktreeTransition(options(path, 'HEAD'));
    await git(path, ['add', 'file.txt']);
    const staged = await captureGitWorktreeTransition(options(path, baseline));
    assert.equal(stableStringify(repeated), stableStringify(unstaged));
    assert.equal(staged.repositoryState.resultSnapshot, unstaged.repositoryState.resultSnapshot);
    assert.deepEqual(staged.provenance.result, unstaged.provenance.result);
  });
});

test('new executable identity is independent of untracked or staged-add layout', {
  skip: process.platform === 'win32' ? 'Windows does not expose the POSIX executable-bit fixture used here.' : false,
}, async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'baseline.txt', 'baseline\n');
    const baseline = await commit(path);
    await fixture(path, 'tool.sh', '#!/bin/sh\n');
    await chmod(join(path, 'tool.sh'), 0o755);

    const untracked = await captureGitWorktreeTransition(options(path, baseline));
    assert.equal(untracked.provenance.result.detailedEntries[0].mode, '100755');
    await git(path, ['add', 'tool.sh']);
    const staged = await captureGitWorktreeTransition(options(path, baseline));

    assert.deepEqual(staged, untracked);
  });
});

test('existing executable identity is independent of tracked or index-removed layout', {
  skip: process.platform === 'win32' ? 'Windows does not expose the POSIX executable-bit fixture used here.' : false,
}, async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'tool.sh', '#!/bin/sh\n');
    await chmod(join(path, 'tool.sh'), 0o755);
    const baseline = await commit(path);

    const tracked = await captureGitWorktreeTransition(options(path, baseline));
    await git(path, ['rm', '--cached', '--quiet', '--', 'tool.sh']);
    const untracked = await captureGitWorktreeTransition(options(path, baseline));

    assert.deepEqual(untracked, tracked);
  });
});

test('core.filemode false mode identity is independent of index classification', {
  skip: process.platform === 'win32' ? 'Windows does not expose the POSIX executable-bit fixture used here.' : false,
}, async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'existing.sh', '#!/bin/sh\n');
    await chmod(join(path, 'existing.sh'), 0o755);
    const baseline = await commit(path);
    await git(path, ['config', 'core.filemode', 'false']);

    const trackedExisting = await captureGitWorktreeTransition(options(path, baseline));
    await git(path, ['rm', '--cached', '--quiet', '--', 'existing.sh']);
    const untrackedExisting = await captureGitWorktreeTransition(options(path, baseline));
    assert.deepEqual(untrackedExisting, trackedExisting);

    await git(path, ['add', 'existing.sh']);
    await fixture(path, 'new.sh', '#!/bin/sh\n');
    await chmod(join(path, 'new.sh'), 0o755);
    const untrackedNew = await captureGitWorktreeTransition(options(path, baseline));
    assert.equal(untrackedNew.provenance.result.detailedEntries[0].mode, '100644');
    await git(path, ['add', 'new.sh']);
    const stagedNew = await captureGitWorktreeTransition(options(path, baseline));

    assert.deepEqual(stagedNew, untrackedNew);
  });
});

test('result identity changes with bytes, path/action, and final executable mode', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'script.sh', '#!/bin/sh\n');
    const baseline = await commit(path);
    await fixture(path, 'script.sh', '#!/bin/sh\necho one\n');
    const bytes = await captureGitWorktreeTransition(options(path, baseline));
    await fixture(path, 'script.sh', '#!/bin/sh\necho two\n');
    const otherBytes = await captureGitWorktreeTransition(options(path, baseline));
    assert.notEqual(bytes.repositoryState.resultSnapshot, otherBytes.repositoryState.resultSnapshot);

    if (process.platform !== 'win32') {
      await fixture(path, 'script.sh', '#!/bin/sh\n');
      await chmod(join(path, 'script.sh'), 0o755);
      const mode = await captureGitWorktreeTransition(options(path, baseline));
      assert.notEqual(mode.repositoryState.resultSnapshot, bytes.repositoryState.resultSnapshot);
      assert.equal(mode.provenance.result.detailedEntries[0].mode, '100755');
    }

    await chmod(join(path, 'script.sh'), 0o644);
    await unlink(join(path, 'script.sh'));
    await fixture(path, 'other.sh', '#!/bin/sh\n');
    const pathAndAction = await captureGitWorktreeTransition(options(path, baseline));
    assert.notEqual(pathAndAction.repositoryState.resultSnapshot, otherBytes.repositoryState.resultSnapshot);
  });
});

test('capture does not modify index or worktree bytes', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'file.txt', 'baseline\n');
    const baseline = await commit(path);
    await fixture(path, 'file.txt', 'dirty\n');
    await git(path, ['add', 'file.txt']);
    await fixture(path, 'untracked.txt', 'untracked\n');
    const indexBefore = await readFile(join(path, '.git', 'index'));
    const statusBefore = await git(path, ['status', '--porcelain=v1', '-z']);
    const trackedBefore = await readFile(join(path, 'file.txt'));
    const untrackedBefore = await readFile(join(path, 'untracked.txt'));
    await captureGitWorktreeTransition(options(path, baseline));
    assert.deepEqual(await readFile(join(path, '.git', 'index')), indexBefore);
    assert.deepEqual(await git(path, ['status', '--porcelain=v1', '-z']), statusBefore);
    assert.deepEqual(await readFile(join(path, 'file.txt')), trackedBefore);
    assert.deepEqual(await readFile(join(path, 'untracked.txt')), untrackedBefore);
  });
});

test('working-tree mode rejects bare repositories', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'file.txt', 'baseline\n');
    const baseline = await commit(path);
    const bare = join(directory, 'bare.git');
    assert.equal((await processResult('git', ['clone', '--quiet', '--bare', path, bare])).code, 0);
    await errorCode(captureGitWorktreeTransition(options(bare, baseline)), 'adapter.worktree-bare');
  });
});

test('committed capture remains independent of dirty working state', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'file.txt', 'baseline\n');
    const baseline = await commit(path);
    await fixture(path, 'file.txt', 'result\n');
    const result = await commit(path);
    await fixture(path, 'file.txt', 'dirty\n');
    const capture = await captureGitTransition({repositoryPath: path, baselineRevision: baseline, resultRevision: result});
    assert.deepEqual(capture.changeSet.changes, [{action: 'modify', path: 'file.txt'}]);
  });
});

test('rejects unmerged index state', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'file.txt', 'base\n');
    const baseline = await commit(path);
    await git(path, ['checkout', '-q', '-b', 'side']);
    await fixture(path, 'file.txt', 'side\n');
    await commit(path, 'side');
    await git(path, ['checkout', '-q', 'main']);
    await fixture(path, 'file.txt', 'main\n');
    await commit(path, 'main');
    const merge = await processResult('git', ['-C', path, 'merge', '--no-edit', 'side']);
    assert.notEqual(merge.code, 0);
    await errorCode(captureGitWorktreeTransition(options(path, baseline)), 'adapter.change-status-unmerged');
  });
});

test('rejects assume-unchanged and skip-worktree index flags', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'file.txt', 'baseline\n');
    const baseline = await commit(path);
    await git(path, ['update-index', '--assume-unchanged', 'file.txt']);
    await errorCode(captureGitWorktreeTransition(options(path, baseline)), 'adapter.worktree-assume-unchanged');
    await git(path, ['update-index', '--no-assume-unchanged', 'file.txt']);
    await git(path, ['update-index', '--skip-worktree', 'file.txt']);
    await errorCode(captureGitWorktreeTransition(options(path, baseline)), 'adapter.worktree-skip-worktree');
  });
});

test('rejects final symlinks, type changes, and nonregular files', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'file.txt', 'baseline\n');
    const baseline = await commit(path);
    await unlink(join(path, 'file.txt'));
    await symlink('target', join(path, 'file.txt'));
    await errorCode(captureGitWorktreeTransition(options(path, baseline)), 'adapter.entry-symlink');
    await unlink(join(path, 'file.txt'));
    await mkdir(join(path, 'file.txt'));
    await errorCode(captureGitWorktreeTransition(options(path, baseline)), 'adapter.change-type');
  });
});

test('rejects file and directory prefix type changes after index removal', async () => {
  await temporary(async (directory) => {
    const firstDirectory = join(directory, 'first');
    await mkdir(firstDirectory);
    const first = await repository(firstDirectory);
    await fixture(first, 'node', 'baseline\n');
    const firstBaseline = await commit(first);
    await git(first, ['rm', '--cached', '--quiet', '--', 'node']);
    await unlink(join(first, 'node'));
    await fixture(first, 'node/child.txt', 'result\n');
    await errorCode(captureGitWorktreeTransition(options(first, firstBaseline)), 'adapter.change-type');

    const secondDirectory = join(directory, 'second');
    await mkdir(secondDirectory);
    const second = await repository(secondDirectory);
    await fixture(second, 'node/child.txt', 'baseline\n');
    const secondBaseline = await commit(second);
    await git(second, ['rm', '--cached', '--quiet', '--', 'node/child.txt']);
    await rm(join(second, 'node'), {recursive: true});
    await fixture(second, 'node', 'result\n');
    await errorCode(captureGitWorktreeTransition(options(second, secondBaseline)), 'adapter.change-type');
  });
});

test('rejects unsupported baseline symlinks and result index gitlinks', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'file.txt', 'baseline\n');
    const baseline = await commit(path);
    const blob = (await git(path, ['hash-object', '-w', '--stdin'], {input: Buffer.from('target')}))
      .toString('ascii').trim();
    const tree = (await git(path, ['mktree', '-z'], {
      input: Buffer.concat([Buffer.from(`120000 blob ${blob}\tlink`, 'ascii'), Buffer.from([0])]),
    })).toString('ascii').trim();
    const symlinkCommit = (await git(path, ['commit-tree', tree, '-p', baseline, '-m', 'symlink']))
      .toString('ascii').trim();
    await errorCode(captureGitWorktreeTransition(options(path, symlinkCommit)), 'adapter.entry-symlink');

    await git(path, ['update-index', '--add', '--cacheinfo', `160000,${baseline},submodule`]);
    await errorCode(captureGitWorktreeTransition(options(path, baseline)), 'adapter.entry-gitlink');
  });
});

test('rejects an untracked POSIX nonregular file', {
  skip: process.platform === 'win32' ? 'Windows does not provide the POSIX FIFO fixture used here.' : false,
}, async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'file.txt', 'baseline\n');
    const baseline = await commit(path);
    const fifo = await processResult('mkfifo', [join(path, 'pipe')]);
    assert.equal(fifo.code, 0);
    await errorCode(captureGitWorktreeTransition(options(path, baseline)), 'adapter.worktree-nonregular');
  });
});

test('rejects invalid portable working-tree paths', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'file.txt', 'baseline\n');
    const baseline = await commit(path);
    await fixture(path, 'bad\\path.txt', 'bad\n');
    await errorCode(captureGitWorktreeTransition(options(path, baseline)), 'adapter.path-invalid');
  });
});

test('repository paths below the root still capture the complete root worktree', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'sub/directory.txt', 'baseline\n');
    await fixture(path, 'root.txt', 'baseline\n');
    const baseline = await commit(path);
    await fixture(path, 'root.txt', 'changed\n');
    const capture = await captureGitWorktreeTransition(options(join(path, 'sub'), baseline));
    assert.deepEqual(capture.changeSet.changes, [{action: 'modify', path: 'root.txt'}]);
  });
});

test('accepts literal wildcard filenames and rejects invalid or non-UTF-8 paths', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'base.txt', 'base\n');
    const baseline = await commit(path);
    await fixture(path, 'literal*.txt', 'star\n');
    await fixture(path, 'literal?.txt', 'question\n');
    const accepted = await captureGitWorktreeTransition(options(path, baseline));
    assert.deepEqual(accepted.changeSet.changes, [
      {action: 'add', path: 'literal*.txt'},
      {action: 'add', path: 'literal?.txt'},
    ]);
    if (process.platform !== 'win32') {
      const blob = (await git(path, ['hash-object', '-w', '--stdin'], {input: Buffer.from('bad\n')}))
        .toString('ascii').trim();
      const indexInput = Buffer.concat([
        Buffer.from(`100644 ${blob}\tbad-`, 'ascii'), Buffer.from([0xff, 0]),
      ]);
      await git(path, ['update-index', '-z', '--index-info'], {input: indexInput});
      await errorCode(captureGitWorktreeTransition(options(path, baseline)), 'adapter.path-encoding');
    }
  });
});

test('inherited Git variables cannot redirect working-tree capture', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'file.txt', 'baseline\n');
    const baseline = await commit(path);
    await fixture(path, 'file.txt', 'dirty\n');
    const expected = await captureGitWorktreeTransition(options(path, baseline));
    const old = process.env.GIT_DIR;
    process.env.GIT_DIR = join(directory, 'missing-private');
    try {
      assert.deepEqual(await captureGitWorktreeTransition(options(path, baseline)), expected);
    } finally {
      if (old === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = old;
    }
  });
});

test('deterministic between-scan mutation rejects unstable worktree', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'file.txt', 'baseline\n');
    const baseline = await commit(path);
    await errorCode(captureGitWorktreeTransitionForTest(options(path, baseline), {
      betweenScans: () => fixture(path, 'file.txt', 'mutated\n'),
    }), 'adapter.worktree-unstable');
  });
});

test('root comparison refuses HEAD movement even when the working files are unchanged', async () => {
  await temporary(async directory => {
    const path = await repository(directory);
    await fixture(path, 'file.txt', 'baseline\n');
    await commit(path);
    await errorCode(captureGitWorktreeTransitionForTest(options(path), {
      requireRoot: true,
      betweenScans: () => git(path, ['commit', '--quiet', '--allow-empty', '-m', 'same tree']),
    }), 'adapter.worktree-unstable');
  });
});

test('configured entry and byte limits fail safely', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'base.txt', 'base\n');
    const baseline = await commit(path);
    await fixture(path, 'added.txt', 'added\n');
    await errorCode(captureGitWorktreeTransitionForTest(options(path, baseline), {
      limits: {maxChangedEntries: 0, maxHashedBytes: 1024},
    }), 'adapter.worktree-entry-limit');
    await errorCode(captureGitWorktreeTransitionForTest(options(path, baseline), {
      limits: {maxChangedEntries: 10, maxHashedBytes: 1},
    }), 'adapter.worktree-byte-limit');
  });
});

test('worktree CLI succeeds with JSON only and redacts failures', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'file.txt', 'baseline\n');
    const baseline = await commit(path);
    await fixture(path, 'file.txt', 'dirty\n');
    const success = await processResult(process.execPath, [CLI_PATH, '--repository', path, '--baseline', baseline]);
    assert.equal(success.code, 0);
    assert.equal(success.stderr.length, 0);
    assert.equal(JSON.parse(success.stdout).captureMode, 'working-tree');
    const failure = await processResult(process.execPath, [
      CLI_PATH, '--repository', '/private/missing', '--baseline', 'secret-ref',
    ]);
    assert.equal(failure.code, 2);
    assert.equal(failure.stderr.length, 0);
    assert.doesNotMatch(failure.stdout.toString('utf8'), /private|missing|secret/u);
  });
});

test('working-tree envelope composes with kernel authorization and invalidates a claim', async () => {
  await temporary(async (directory) => {
    const path = await repository(directory);
    await fixture(path, 'docs/page.md', 'baseline\n');
    const baseline = await commit(path);
    await fixture(path, 'docs/page.md', 'changed\n');
    const capture = await captureGitWorktreeTransition(options(path, baseline));
    const evaluation = evaluate({
      repositoryState: capture.repositoryState,
      authorization: {
        version: '1', id: 'auth:external', baselineSnapshot: capture.repositoryState.baselineSnapshot,
        allowedPathSelectors: [{kind: 'path', value: 'docs/page.md'}], deniedPathSelectors: [],
        allowedActions: ['modify'], requiredEvidence: [],
      },
      changeSet: capture.changeSet,
      claims: {
        version: '1', claims: [{
          id: 'claim:docs-current', state: 'current',
          snapshot: capture.repositoryState.baselineSnapshot,
          pathDependencySelectors: [{kind: 'path', value: 'docs/page.md'}],
        }],
      },
    });
    assert.equal(evaluation.decision, 'accept');
    assert.equal(evaluation.claims[0].status, 'invalidated');
  });
});
