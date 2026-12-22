/** @copyright Copyright (c) 2026 LindemannRock */
import {constants as fsConstants} from 'node:fs';
import {lstat, open, realpath} from 'node:fs/promises';
import {isAbsolute, resolve} from 'node:path';
import {MAX_OBJECT_BYTES} from './constants.mjs';
import {SuiteStoreError} from './errors.mjs';

function sameFile(left, right) {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size && left.mtimeMs === right.mtimeMs;
}

function ownedWithMode(stats, mode) {
  return (stats.mode & 0o777) === mode && typeof process.getuid === 'function' && stats.uid === process.getuid();
}

export function requirePrivateStorePlatform() {
  if (process.platform === 'win32' || typeof process.getuid !== 'function') {
    throw new SuiteStoreError('store.platform-unsupported');
  }
}

export async function assertPrivateOwnedDirectory(path, code) {
  requirePrivateStorePlatform();
  if (typeof path !== 'string' || !isAbsolute(path) || resolve(path) !== path) throw new SuiteStoreError(code, 4);
  const stats = await lstat(path).catch(() => null);
  if (
    stats === null || !stats.isDirectory() || stats.isSymbolicLink() || !ownedWithMode(stats, 0o700) ||
    await realpath(path).catch(() => null) !== path
  ) throw new SuiteStoreError(code, 4);
  return path;
}

export async function readSafeRegularFile(path, code, maximumBytes = MAX_OBJECT_BYTES, {afterMetadata, afterRead} = {}) {
  requirePrivateStorePlatform();
  if (typeof path !== 'string' || !isAbsolute(path) || resolve(path) !== path) throw new SuiteStoreError(code, 4);
  let before;
  try { before = await lstat(path); } catch { throw new SuiteStoreError(code, 4); }
  if (!before.isFile() || before.isSymbolicLink() || !ownedWithMode(before, 0o600) || before.size > maximumBytes || await realpath(path).catch(() => null) !== path) {
    throw new SuiteStoreError(code, 4);
  }
  if (afterMetadata !== undefined) await afterMetadata();
  let handle;
  try {
    handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    const opened = await handle.stat();
    if (!opened.isFile() || !ownedWithMode(opened, 0o600) || !sameFile(before, opened) || opened.size > maximumBytes) throw new SuiteStoreError(code, 4);
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (!sameFile(opened, after) || bytes.length !== opened.size) throw new SuiteStoreError(code, 4);
    if (afterRead !== undefined) await afterRead();
    const named = await lstat(path).catch(() => null);
    if (named === null || named.isSymbolicLink() || !sameFile(opened, named) || await realpath(path).catch(() => null) !== path) {
      throw new SuiteStoreError(code, 4);
    }
    return bytes;
  } catch (error) {
    if (error instanceof SuiteStoreError) throw error;
    throw new SuiteStoreError(code, 4);
  } finally {
    if (handle !== undefined) {
      try { await handle.close(); } catch { throw new SuiteStoreError(code, 4); }
    }
  }
}
