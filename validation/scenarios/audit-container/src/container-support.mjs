/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile, writeFile} from 'node:fs/promises';

import {stableStringify} from '@proof-carrying-workflows/kernel';
import {FIXED_ENVIRONMENT} from './constants.mjs';

const execFileAsync = promisify(execFile);

export async function run(file, args, {cwd, allowFailure = false} = {}) {
  try {
    const result = await execFileAsync(file, args, {
      cwd,
      encoding: 'buffer',
      env: {
        HOME: '/tmp/home',
        PATH: '/usr/local/bin:/usr/bin:/bin',
        ...FIXED_ENVIRONMENT,
      },
      maxBuffer: 8 * 1024 * 1024,
      timeout: 15_000,
      windowsHide: true,
    });
    return {exitCode: 0, stderr: result.stderr, stdout: result.stdout};
  } catch (error) {
    if (!allowFailure) throw error;
    return {
      exitCode: Number.isInteger(error.code) ? error.code : null,
      launchError: !Number.isInteger(error.code),
      stderr: Buffer.isBuffer(error.stderr) ? error.stderr : Buffer.alloc(0),
      stdout: Buffer.isBuffer(error.stdout) ? error.stdout : Buffer.alloc(0),
    };
  }
}

export async function runGit(cwd, args) {
  return run('git', args, {cwd});
}

export async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

export async function writeJson(file, value) {
  await writeFile(file, stableStringify(value), {encoding: 'utf8'});
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export async function fileDigest(file) {
  return sha256(await readFile(file));
}

export async function portableFileDigest(file) {
  return `sha256:${await fileDigest(file)}`;
}

export function sameValue(left, right) {
  return stableStringify(left) === stableStringify(right);
}
