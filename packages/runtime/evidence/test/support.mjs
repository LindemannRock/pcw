/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {promisify} from 'node:util';

import {captureGitWorktreeTransition} from '@proof-carrying-workflows/git-adapter';

const execFileAsync = promisify(execFile);

function gitEnvironment() {
  return {
    GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_AUTHOR_NAME: 'Evidence Fixture',
    GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Evidence Fixture',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_PAGER: 'cat',
    GIT_TERMINAL_PROMPT: '0',
    LANG: 'C',
    LC_ALL: 'C',
    PATH: process.env.PATH,
    TZ: 'UTC',
  };
}

export async function runGit(repositoryPath, argumentsList) {
  return execFileAsync('git', argumentsList, {
    cwd: repositoryPath,
    encoding: 'buffer',
    env: gitEnvironment(),
    maxBuffer: 16 * 1024 * 1024,
  });
}

export async function sha256File(file) {
  return `sha256:${createHash('sha256').update(await readFile(file)).digest('hex')}`;
}

export async function createFixture() {
  const temporaryRoot = await realpath(await mkdtemp(join(tmpdir(), 'pcw-evidence.')));
  const repositoryPath = join(temporaryRoot, 'repository');
  await mkdir(join(repositoryPath, 'src'), {recursive: true});
  await mkdir(join(repositoryPath, 'subdir'), {recursive: true});
  await writeFile(
    join(repositoryPath, '.gitignore'),
    'runner-output/\nignored.txt\nlinked\n',
  );
  await writeFile(join(repositoryPath, 'src/value.txt'), 'baseline\n');
  await writeFile(join(repositoryPath, 'subdir/.keep'), 'kept\n');
  await writeFile(join(repositoryPath, 'ignored.txt'), 'ignored baseline\n');
  await runGit(repositoryPath, ['init', '--initial-branch', 'main']);
  await runGit(repositoryPath, ['add', '--', '.']);
  await runGit(repositoryPath, ['commit', '--no-gpg-sign', '-m', 'Seed fixture']);
  const capture = await captureGitWorktreeTransition({repositoryPath, baselineRevision: 'HEAD'});
  return {
    baselineSnapshot: capture.repositoryState.baselineSnapshot,
    repositoryPath,
    temporaryRoot,
    async cleanup() {
      await rm(temporaryRoot, {recursive: true, force: true});
    },
  };
}

export async function executableFor(file = process.execPath) {
  const path = await realpath(file);
  return {path, sha256: await sha256File(path)};
}

export async function makeExecutable(temporaryRoot, name, contents) {
  const file = join(temporaryRoot, name);
  await writeFile(file, contents);
  await chmod(file, 0o755);
  return file;
}

export async function basePlan(fixture, checks) {
  return {
    version: '1',
    id: 'plan:evidence:test',
    authorizationId: 'authorization:test',
    baselineSnapshot: fixture.baselineSnapshot,
    checks,
  };
}

export async function nodeCheck(overrides = {}) {
  return {
    id: 'node-check',
    executable: await executableFor(),
    arguments: ['-e', 'process.exit(0)'],
    workingDirectory: '.',
    environment: {},
    timeoutMilliseconds: 2_000,
    maxOutputBytes: 1024 * 1024,
    ...overrides,
  };
}

export async function repositoryGuard(repositoryPath) {
  const [head, status, index] = await Promise.all([
    runGit(repositoryPath, ['rev-parse', 'HEAD']),
    runGit(repositoryPath, ['status', '--porcelain=v1', '-z', '--untracked-files=all']),
    readFile(join(repositoryPath, '.git/index')),
  ]);
  return {
    head: head.stdout.toString('utf8').trim(),
    indexDigest: createHash('sha256').update(index).digest('hex'),
    status: status.stdout.toString('base64'),
  };
}

export async function waitForFile(file, maximumMilliseconds = 2_000) {
  const deadline = Date.now() + maximumMilliseconds;
  while (Date.now() < deadline) {
    try {
      return await readFile(file, 'utf8');
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  throw new Error('file was not created');
}

export function processExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error?.code === 'ESRCH') return false;
    throw error;
  }
}

export function processGroupExists(processGroupId) {
  try {
    process.kill(-processGroupId, 0);
    return true;
  } catch (error) {
    if (error?.code === 'ESRCH') return false;
    throw error;
  }
}
