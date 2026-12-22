/** @copyright Copyright (c) 2026 LindemannRock */
import {constants as fsConstants} from 'node:fs';
import {lstat, open, realpath} from 'node:fs/promises';
import {isAbsolute, relative, resolve, sep} from 'node:path';
import {MAX_INPUT_BYTES} from './constants.mjs';
import {OrchestratorError} from './errors.mjs';

export function isInside(parent, candidate) {
  const rel = relative(parent, candidate);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
}

export async function canonicalExistingDirectory(path, code) {
  if (typeof path !== 'string' || path.length === 0 || !isAbsolute(path)) throw new OrchestratorError(code);
  let stats;
  try {
    stats = await lstat(path);
  } catch {
    throw new OrchestratorError(code);
  }
  if (!stats.isDirectory() || stats.isSymbolicLink()) throw new OrchestratorError(code);
  const canonical = await realpath(path).catch(() => null);
  if (canonical === null || canonical !== resolve(path)) throw new OrchestratorError(code);
  return canonical;
}

export async function readSafeFile(path, code) {
  if (typeof path !== 'string' || path.length === 0 || !isAbsolute(path)) throw new OrchestratorError(code);
  const canonicalPath = resolve(path);
  let stats;
  try {
    stats = await lstat(canonicalPath);
  } catch {
    throw new OrchestratorError(code);
  }
  if (!stats.isFile() || stats.isSymbolicLink() || stats.size > MAX_INPUT_BYTES) throw new OrchestratorError(code);
  if (await realpath(canonicalPath).catch(() => null) !== canonicalPath) throw new OrchestratorError(code);
  let handle;
  try {
    handle = await open(canonicalPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    const handleStats = await handle.stat();
    if (!handleStats.isFile() || handleStats.size !== stats.size) throw new OrchestratorError(code);
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (after.size !== handleStats.size || after.mtimeMs !== handleStats.mtimeMs) throw new OrchestratorError(code);
    return bytes;
  } catch (error) {
    if (error instanceof OrchestratorError) throw error;
    throw new OrchestratorError(code);
  } finally {
    await handle?.close().catch(() => {});
  }
}

export async function readJsonFile(path, code) {
  const bytes = await readSafeFile(path, code);
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new OrchestratorError(code);
  }
}
