/** @copyright Copyright (c) 2026 LindemannRock */
import {lstat, realpath} from 'node:fs/promises';
import {dirname, isAbsolute, relative, resolve, sep} from 'node:path';
import {SuiteStoreError} from './errors.mjs';

function contains(parent, child) {
  const value = relative(parent, child);
  return value === '' || (value !== '..' && !value.startsWith('..' + sep) && !isAbsolute(value));
}

export async function canonicalExistingDirectory(path, code) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new SuiteStoreError(code);
  const requested = resolve(path);
  const stats = await lstat(requested).catch(() => null);
  if (stats === null || !stats.isDirectory() || stats.isSymbolicLink()) throw new SuiteStoreError(code);
  const actual = await realpath(requested).catch(() => null);
  if (actual === null || actual !== requested) throw new SuiteStoreError(code);
  return actual;
}

export async function canonicalProspectiveDirectory(path, code) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new SuiteStoreError(code);
  const requested = resolve(path);
  const stats = await lstat(requested).catch((error) => error?.code === 'ENOENT' ? null : Promise.reject(error));
  if (stats !== null) return canonicalExistingDirectory(requested, code);
  const parent = await canonicalExistingDirectory(dirname(requested), code);
  if (resolve(parent, requested.slice(parent.length + 1)) !== requested) throw new SuiteStoreError(code);
  return requested;
}

export async function assertPathNonOverlap(leftPath, rightPath, code = 'store.path-overlap') {
  const left = await canonicalProspectiveDirectory(leftPath, code);
  const right = await canonicalExistingDirectory(rightPath, code);
  if (contains(left, right) || contains(right, left)) throw new SuiteStoreError(code);
  return Object.freeze({left, right});
}
