/** @copyright Copyright (c) 2026 LindemannRock */
import {execFile} from 'node:child_process';
import {realpath} from 'node:fs/promises';
import {promisify} from 'node:util';
import {digestBytes} from './digests.mjs';
import {SuiteGovernanceScenarioError} from './errors.mjs';

const execFileAsync = promisify(execFile);
const COMMIT_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const AUTHOR_ENVIRONMENT_KEYS = new Set([
  'GIT_AUTHOR_DATE',
  'GIT_AUTHOR_EMAIL',
  'GIT_AUTHOR_NAME',
  'GIT_COMMITTER_DATE',
  'GIT_COMMITTER_EMAIL',
  'GIT_COMMITTER_NAME',
]);

export function buildScenarioGitEnvironment(overrides = {}) {
  if (overrides === null || typeof overrides !== 'object' || Array.isArray(overrides)) {
    throw new SuiteGovernanceScenarioError('scenario.git-environment-invalid');
  }
  const environment = {
    GIT_ALLOW_PROTOCOL: '',
    GIT_ATTR_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_NO_LAZY_FETCH: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_PAGER: 'cat',
    GIT_PROTOCOL_FROM_USER: '0',
    GIT_TERMINAL_PROMPT: '0',
    LANG: 'C',
    LC_ALL: 'C',
    PAGER: 'cat',
  };
  if (typeof process.env.PATH === 'string') environment.PATH = process.env.PATH;
  for (const [key, value] of Object.entries(overrides)) {
    if (!AUTHOR_ENVIRONMENT_KEYS.has(key) || typeof value !== 'string' || value.length === 0) {
      throw new SuiteGovernanceScenarioError('scenario.git-environment-invalid');
    }
    environment[key] = value;
  }
  return environment;
}

function argumentsFor(repositoryPath, argumentsList) {
  return [
    '--no-pager',
    '--no-replace-objects',
    '--no-optional-locks',
    '-c',
    'core.hooksPath=',
    '-c',
    'diff.external=',
    '-C',
    repositoryPath,
    ...argumentsList,
  ];
}

async function git(repositoryPath, argumentsList, encoding = 'utf8') {
  try {
    const result = await execFileAsync('git', argumentsFor(repositoryPath, argumentsList), {
      encoding: encoding === 'buffer' ? null : encoding,
      env: buildScenarioGitEnvironment(),
      maxBuffer: 16 * 1024 * 1024,
      timeout: 30_000,
      windowsHide: true,
    });
    return result.stdout;
  } catch {
    throw new SuiteGovernanceScenarioError('scenario.git-failed', 4);
  }
}

async function gitPredicate(repositoryPath, argumentsList) {
  try {
    await execFileAsync('git', argumentsFor(repositoryPath, argumentsList), {
      encoding: null,
      env: buildScenarioGitEnvironment(),
      maxBuffer: 1024 * 1024,
      timeout: 30_000,
      windowsHide: true,
    });
    return true;
  } catch (error) {
    if (error?.code === 1) return false;
    throw new SuiteGovernanceScenarioError('scenario.git-failed', 4);
  }
}

export async function resolveRepository(path) {
  try {
    return await realpath(path);
  } catch {
    throw new SuiteGovernanceScenarioError('scenario.repository-unavailable', 4);
  }
}

export async function resolveExactCommit(repositoryPath, revision, code) {
  if (typeof revision !== 'string' || !COMMIT_PATTERN.test(revision)) {
    throw new SuiteGovernanceScenarioError(code);
  }
  const resolved = (await git(repositoryPath, ['rev-parse', '--verify', `${revision}^{commit}`])).trim();
  if (!COMMIT_PATTERN.test(resolved) || resolved !== revision) throw new SuiteGovernanceScenarioError(code);
  return resolved;
}

export async function captureCleanRepositoryFingerprint(repositoryPath) {
  const [head, index, status] = await Promise.all([
    git(repositoryPath, ['rev-parse', '--verify', 'HEAD^{commit}']),
    git(repositoryPath, ['ls-files', '--stage', '-z'], 'buffer'),
    git(repositoryPath, ['status', '--porcelain=v1', '-z', '--untracked-files=all'], 'buffer'),
  ]);
  const headCommit = head.trim();
  if (!COMMIT_PATTERN.test(headCommit)) throw new SuiteGovernanceScenarioError('scenario.head-invalid', 4);
  if (status.length !== 0) throw new SuiteGovernanceScenarioError('scenario.target-dirty', 4);
  return Object.freeze({
    headCommit,
    indexDigest: digestBytes(index),
    statusDigest: digestBytes(status),
  });
}

export async function assertBaselineAncestor(repositoryPath, baselineCommit, currentCommit) {
  if (!COMMIT_PATTERN.test(baselineCommit) || !COMMIT_PATTERN.test(currentCommit)) {
    throw new SuiteGovernanceScenarioError('scenario.revision-invalid', 4);
  }
  if (!await gitPredicate(repositoryPath, ['merge-base', '--is-ancestor', baselineCommit, currentCommit])) {
    throw new SuiteGovernanceScenarioError('scenario.baseline-not-ancestor', 4);
  }
}

export function assertRepositoryUnchanged(before, after) {
  if (
    before.headCommit !== after.headCommit ||
    before.indexDigest !== after.indexDigest ||
    before.statusDigest !== after.statusDigest
  ) throw new SuiteGovernanceScenarioError('scenario.target-mutated', 4);
}

export async function gitForDisposable(repositoryPath, argumentsList, environment = {}) {
  try {
    return (await execFileAsync('git', argumentsFor(repositoryPath, argumentsList), {
      encoding: 'utf8',
      env: buildScenarioGitEnvironment(environment),
      maxBuffer: 4 * 1024 * 1024,
      timeout: 30_000,
      windowsHide: true,
    })).stdout.trim();
  } catch {
    throw new SuiteGovernanceScenarioError('scenario.disposable-git-failed', 4);
  }
}
