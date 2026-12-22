/** @copyright Copyright (c) 2026 LindemannRock */
import {execFile} from 'node:child_process';
import {access, lstat, realpath} from 'node:fs/promises';
import {isAbsolute, resolve} from 'node:path';
import {TextDecoder} from 'node:util';

import {stableStringify} from '@proof-carrying-workflows/kernel';

import {HOSTNAME, VERSION} from './constants.mjs';
import {GitHubRepositoryCustodyError} from './errors.mjs';

const MAX_OUTPUT = 4 * 1024 * 1024;
const MAX_INPUT = 1024 * 1024;
const decoder = new TextDecoder('utf-8', {fatal: true});

function requireValue(condition, code = 'github-custody.input-invalid') {
  if (!condition) throw new GitHubRepositoryCustodyError(code);
}

function controlledEnvironment() {
  const environment = {
    LANG: 'C',
    LC_ALL: 'C',
    GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
  };
  for (const name of ['HOME', 'XDG_CONFIG_HOME']) {
    if (typeof process.env[name] === 'string' && process.env[name].length > 0) {
      environment[name] = process.env[name];
    }
  }
  return environment;
}

function defaultExecuteGh({ghExecutable, argumentsList, stdin, environment}) {
  return new Promise((resolveResult) => {
    const child = execFile(ghExecutable, argumentsList, {
      encoding: 'buffer',
      env: environment,
      maxBuffer: MAX_OUTPUT,
      timeout: 30_000,
      windowsHide: true,
    }, (error, stdout, stderr) => {
      const safeStdout = Buffer.isBuffer(stdout) ? Buffer.from(stdout) : Buffer.alloc(0);
      const safeStderr = Buffer.isBuffer(stderr) ? Buffer.from(stderr) : Buffer.alloc(0);
      const statusMatch = safeStderr.toString('utf8').match(/\bHTTP\s+(\d{3})\b/u);
      resolveResult({
        code: error === null ? 0 : (Number.isSafeInteger(error?.code) ? error.code : 127),
        status: error === null ? 200 : (statusMatch === null ? 0 : Number(statusMatch[1])),
        stdout: safeStdout,
        stderr: safeStderr,
      });
    });
    child.on('error', () => {});
    child.stdin.end(stdin);
  });
}

export async function canonicalGhExecutable(path) {
  requireValue(typeof path === 'string' && isAbsolute(path) && resolve(path) === path, 'github-custody.path-invalid');
  let canonical;
  try {
    canonical = await realpath(path);
    const stat = await lstat(path);
    await access(path);
    requireValue(stat.isFile() && canonical === path, 'github-custody.path-invalid');
  } catch (error) {
    if (error instanceof GitHubRepositoryCustodyError) throw error;
    throw new GitHubRepositoryCustodyError('github-custody.path-invalid');
  }
  return canonical;
}

export function createGitHubApiContext(ghExecutable, capabilities = {}) {
  const executeGh = capabilities.executeGh ?? defaultExecuteGh;
  requireValue(typeof executeGh === 'function');
  return {ghExecutable, executeGh};
}

export async function callGitHubApi(context, {method, path, body = null}) {
  requireValue(['GET', 'POST', 'PATCH'].includes(method) && typeof path === 'string' && path.length > 0);
  const stdin = body === null ? Buffer.alloc(0) : Buffer.from(`${stableStringify(body)}\n`, 'utf8');
  requireValue(stdin.byteLength <= MAX_INPUT, 'github-custody.input-too-large');
  const argumentsList = [
    'api',
    '--hostname', HOSTNAME,
    '--method', method,
    path,
  ];
  if (body !== null) argumentsList.push('--input', '-');
  let result;
  try {
    result = await context.executeGh({
      version: VERSION,
      ghExecutable: context.ghExecutable,
      argumentsList: Object.freeze([...argumentsList]),
      stdin: Buffer.from(stdin),
      environment: Object.freeze({...controlledEnvironment()}),
    });
  } catch {
    return {available: false, status: 0, value: null};
  }
  if (
    result === null || typeof result !== 'object' || Array.isArray(result) ||
    !Number.isSafeInteger(result.code) || result.code < 0 ||
    !Number.isSafeInteger(result.status) || result.status < 0 || result.status > 599 ||
    !(result.stdout instanceof Uint8Array) || !(result.stderr instanceof Uint8Array) ||
    result.stdout.byteLength > MAX_OUTPUT || result.stderr.byteLength > MAX_OUTPUT
  ) return {available: false, status: 0, value: null};
  if (result.code !== 0) return {available: false, status: result.status, value: null};
  if (result.status < 200 || result.status >= 300) {
    return {available: false, status: result.status, value: null};
  }
  try {
    const text = decoder.decode(result.stdout);
    const value = JSON.parse(text);
    requireValue(value !== null && typeof value === 'object' && !Array.isArray(value));
    return {available: true, status: result.status, value};
  } catch {
    return {available: false, status: result.status, value: null};
  }
}
