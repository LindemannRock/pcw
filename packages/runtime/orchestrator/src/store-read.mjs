/** @copyright Copyright (c) 2026 LindemannRock */
import {lstat, readFile, readdir, realpath} from 'node:fs/promises';
import {isAbsolute, join, resolve} from 'node:path';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {DIGEST_PATTERN, ID_PATTERN} from './constants.mjs';
import {digestBytes} from './digests.mjs';
import {OrchestratorError} from './errors.mjs';

const LAYOUT_DIRECTORIES = Object.freeze(['locks', 'objects', 'runs', 'tmp']);

export async function assertExistingDirectory(path, code, exitCode = 2) {
  const stats = await lstat(path).catch(() => null);
  if (stats === null || !stats.isDirectory() || stats.isSymbolicLink()) throw new OrchestratorError(code, exitCode);
  if (await realpath(path).catch(() => null) !== resolve(path)) throw new OrchestratorError(code, exitCode);
}

export async function openExistingRunStore(path, {allowActiveWriter = false} = {}) {
  if (typeof path !== 'string' || path.length === 0 || !isAbsolute(path)) throw new OrchestratorError('store.path-invalid');
  const root = resolve(path);
  await assertExistingDirectory(root, 'store.path-unsafe');
  const entries = (await readdir(root)).sort();
  if (
    entries.length !== LAYOUT_DIRECTORIES.length ||
    entries.some((name, index) => name !== LAYOUT_DIRECTORIES[index])
  ) throw new OrchestratorError('store.layout-invalid', 4);
  for (const name of LAYOUT_DIRECTORIES) await assertExistingDirectory(join(root, name), 'store.layout-unsafe', 4);
  const lockEntries = await readdir(join(root, 'locks'));
  const temporaryEntries = await readdir(join(root, 'tmp'));
  if (!allowActiveWriter && lockEntries.length !== 0) throw new OrchestratorError('store.busy', 4);
  if (temporaryEntries.length !== 0 && (!allowActiveWriter || lockEntries.length === 0)) {
    throw new OrchestratorError('store.partial-write', 4);
  }
  return root;
}

export async function readRun(root, runId) {
  if (!ID_PATTERN.test(runId)) throw new OrchestratorError('run.id-invalid');
  const runDirectory = join(root, 'runs', runId);
  await assertExistingDirectory(runDirectory, 'run.not-found', 4);
  const names = (await readdir(runDirectory)).sort();
  if (names.length === 0) throw new OrchestratorError('run.history-missing', 4);
  const events = [];
  for (let index = 0; index < names.length; index += 1) {
    const match = /^(\d{6})-([0-9a-f]{64})\.json$/u.exec(names[index]);
    if (match === null || Number(match[1]) !== index) throw new OrchestratorError('run.history-layout', 4);
    const path = join(runDirectory, names[index]);
    const stats = await lstat(path).catch(() => null);
    if (stats === null || !stats.isFile() || stats.isSymbolicLink()) throw new OrchestratorError('run.history-layout', 4);
    const bytes = await readFile(path);
    if (digestBytes(bytes) !== `sha256:${match[2]}`) throw new OrchestratorError('run.event-tampered', 4);
    let event;
    try { event = JSON.parse(bytes.toString('utf8')); } catch { throw new OrchestratorError('run.event-invalid', 4); }
    if (stableStringify(event) !== bytes.toString('utf8')) throw new OrchestratorError('run.event-noncanonical', 4);
    events.push(event);
  }
  return {events};
}

function collectReferences(events) {
  const digests = new Set();
  for (const event of events) {
    for (const value of Object.values(event.payload ?? {})) {
      if (value && typeof value === 'object' && DIGEST_PATTERN.test(value.digest ?? '')) digests.add(value.digest);
    }
  }
  return digests;
}

export async function readReferencedObjects(root, events) {
  const objects = new Map();
  for (const digest of collectReferences(events)) {
    const path = join(root, 'objects', digest.slice('sha256:'.length));
    const stats = await lstat(path).catch(() => null);
    if (stats === null || !stats.isFile() || stats.isSymbolicLink()) throw new OrchestratorError('run.object-missing', 4);
    objects.set(digest, await readFile(path));
  }
  return objects;
}
