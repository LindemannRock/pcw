/** @copyright Copyright (c) 2026 LindemannRock */
import {execFile} from 'node:child_process';

import {GitAdapterError} from './errors.mjs';

const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const TIMEOUT_MILLISECONDS = 15_000;

/**
 * Build the controlled environment for Git without mutating the inherited
 * environment. The platform argument is explicit so portability behavior can
 * be verified independently of the host running the tests.
 */
export function buildGitEnvironment(inheritedEnvironment, platform) {
  const environment = {};

  for (const [key, value] of Object.entries(inheritedEnvironment)) {
    if (!key.toUpperCase().startsWith('GIT_')) {
      environment[key] = value;
    }
  }

  const nullDevice = platform === 'win32' ? 'NUL' : '/dev/null';

  return {
    ...environment,
    GIT_ALLOW_PROTOCOL: '',
    GIT_ATTR_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: nullDevice,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_SYSTEM: nullDevice,
    GIT_NO_LAZY_FETCH: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_PAGER: 'cat',
    GIT_PROTOCOL_FROM_USER: '0',
    GIT_TERMINAL_PROMPT: '0',
    LANG: 'C',
    LC_ALL: 'C',
    PAGER: 'cat',
  };
}

function classifyExecutionFailure(error, failureCode) {
  if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
    return new GitAdapterError('adapter.git-output-limit');
  }

  if (error?.killed === true || error?.signal === 'SIGTERM') {
    return new GitAdapterError('adapter.git-timeout');
  }

  return new GitAdapterError(failureCode);
}

/**
 * Run one fixed Git operation without a shell. Only callers in this package
 * choose `operationArguments`; public input is passed solely as an argument
 * consumed by a known option or after option termination.
 */
export function runGit(repositoryPath, operationArguments, failureCode) {
  const argumentsList = [
    '--no-pager',
    '--no-replace-objects',
    '--no-optional-locks',
    '-c',
    'core.hooksPath=',
    '-c',
    'diff.external=',
    '-C',
    repositoryPath,
    ...operationArguments,
  ];

  return new Promise((resolve, reject) => {
    execFile(
      'git',
      argumentsList,
      {
        encoding: null,
        env: buildGitEnvironment(process.env, process.platform),
        maxBuffer: MAX_OUTPUT_BYTES,
        timeout: TIMEOUT_MILLISECONDS,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error !== null) {
          reject(classifyExecutionFailure(error, failureCode));
          return;
        }

        resolve(stdout);
      },
    );
  });
}

/**
 * Run a fixed Git predicate whose documented result uses exit 0/1. Callers
 * still choose every operation; caller data is supplied only after `--`.
 */
export function runGitPredicate(repositoryPath, operationArguments, failureCode) {
  const argumentsList = [
    '--no-pager',
    '--no-replace-objects',
    '--no-optional-locks',
    '-c',
    'core.hooksPath=',
    '-c',
    'diff.external=',
    '-C',
    repositoryPath,
    ...operationArguments,
  ];

  return new Promise((resolve, reject) => {
    execFile(
      'git',
      argumentsList,
      {
        encoding: null,
        env: buildGitEnvironment(process.env, process.platform),
        maxBuffer: MAX_OUTPUT_BYTES,
        timeout: TIMEOUT_MILLISECONDS,
        windowsHide: true,
      },
      (error) => {
        if (error === null) {
          resolve(true);
          return;
        }
        if (error.code === 1) {
          resolve(false);
          return;
        }
        reject(classifyExecutionFailure(error, failureCode));
      },
    );
  });
}
