/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {mkdir, mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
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

async function runGit(repositoryPath, argumentsList) {
  return execFileAsync('git', argumentsList, {
    cwd: repositoryPath,
    encoding: 'buffer',
    env: gitEnvironment(),
    maxBuffer: 16 * 1024 * 1024,
  });
}

export async function createFixture() {
  const temporaryRoot = await realpath(
    await mkdtemp(join(tmpdir(), 'pcw-authenticated-provenance.')),
  );
  const repositoryPath = join(temporaryRoot, 'repository');
  await mkdir(join(repositoryPath, 'src'), {recursive: true});
  await mkdir(join(repositoryPath, 'subdir'), {recursive: true});
  await writeFile(join(repositoryPath, '.gitignore'), 'runner-output/\nignored.txt\nlinked\n');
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

async function executableFor(file = process.execPath) {
  const executablePath = await realpath(file);
  const digest = createHash('sha256').update(await readFile(executablePath)).digest('hex');
  return {path: executablePath, sha256: `sha256:${digest}`};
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
