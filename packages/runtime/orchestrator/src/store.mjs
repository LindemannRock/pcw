/** @copyright Copyright (c) 2026 LindemannRock */
import {randomBytes} from 'node:crypto';
import {link, lstat, mkdir, open, readFile, readdir, rmdir, rm, unlink} from 'node:fs/promises';
import {basename, dirname, join, resolve} from 'node:path';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {ID_PATTERN} from './constants.mjs';
import {digestBytes, digestRecord} from './digests.mjs';
import {OrchestratorError} from './errors.mjs';
import {
  assertExistingDirectory,
  openExistingRunStore,
  readReferencedObjects,
  readRun,
} from './store-read.mjs';
import {verifyRunHistory} from './verification.mjs';

export async function resolveStorePath(path) {
  if (typeof path !== 'string' || path.length === 0 || !path.startsWith('/')) throw new OrchestratorError('store.path-invalid');
  const requested = resolve(path);
  const existing = await lstat(requested).catch((error) => error?.code === 'ENOENT' ? null : Promise.reject(error));
  if (existing !== null) {
    await assertExistingDirectory(requested, 'store.path-unsafe');
    return requested;
  }
  const parent = dirname(requested);
  await assertExistingDirectory(parent, 'store.parent-unsafe');
  if (basename(requested) === '.' || basename(requested) === '..') throw new OrchestratorError('store.path-invalid');
  return requested;
}

async function validateReusableStore(root) {
  await openExistingRunStore(root);
  const objectNames = (await readdir(join(root, 'objects'))).sort();
  for (const name of objectNames) {
    if (!/^[0-9a-f]{64}$/u.test(name)) throw new OrchestratorError('store.object-layout-invalid');
    const path = join(root, 'objects', name);
    const stats = await lstat(path).catch(() => null);
    if (stats === null || !stats.isFile() || stats.isSymbolicLink()) {
      throw new OrchestratorError('store.object-layout-unsafe');
    }
    if (digestBytes(await readFile(path)) !== `sha256:${name}`) throw new OrchestratorError('store.object-invalid');
  }

  const referenced = new Set();
  const runNames = (await readdir(join(root, 'runs'))).sort();
  for (const runId of runNames) {
    if (!/^run-[0-9a-f]{40}$/u.test(runId)) throw new OrchestratorError('store.run-layout-invalid');
    const {events} = await readRun(root, runId);
    const objects = await readReferencedObjects(root, events);
    const summary = verifyRunHistory(events, objects);
    if (summary.runId !== runId) throw new OrchestratorError('store.run-layout-invalid');
    for (const digest of objects.keys()) referenced.add(digest.slice('sha256:'.length));
  }
  if (objectNames.some((name) => !referenced.has(name))) throw new OrchestratorError('store.object-unreferenced');
}

async function createLayout(root, removeRootOnFailure) {
  const created = [];
  try {
    for (const name of ['objects', 'runs', 'locks', 'tmp']) {
      const path = join(root, name);
      await mkdir(path);
      created.push(path);
      await assertExistingDirectory(path, 'store.layout-unsafe');
    }
    await openExistingRunStore(root);
  } catch (error) {
    for (const path of created.reverse()) await rmdir(path).catch(() => {});
    if (removeRootOnFailure) await rmdir(root).catch(() => {});
    if (error instanceof OrchestratorError) throw error;
    throw new OrchestratorError('store.layout-failed');
  }
}

async function atomicImmutableWrite(root, finalPath, bytes) {
  const temporary = join(root, 'tmp', `write-${randomBytes(16).toString('hex')}`);
  let created = false;
  try {
    const handle = await open(temporary, 'wx', 0o600);
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await link(temporary, finalPath);
      created = true;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      const existing = await readFile(finalPath);
      if (!existing.equals(bytes)) throw new OrchestratorError('store.immutable-conflict', 3);
    }
  } catch (error) {
    if (error instanceof OrchestratorError) throw error;
    throw new OrchestratorError('store.write-failed');
  } finally {
    await unlink(temporary).catch(() => {});
  }
  return created;
}

export async function initializeRunStore(path) {
  const root = await resolveStorePath(path);
  const existing = await lstat(root).catch((error) => error?.code === 'ENOENT' ? null : Promise.reject(error));
  if (existing === null) {
    try {
      await mkdir(root);
    } catch {
      throw new OrchestratorError('store.create-failed');
    }
    await createLayout(root, true);
    return root;
  }
  await assertExistingDirectory(root, 'store.path-unsafe');
  const entries = await readdir(root);
  if (entries.length === 0) {
    await createLayout(root, false);
    return root;
  }
  try {
    await validateReusableStore(root);
  } catch (error) {
    if (error instanceof OrchestratorError && error.code === 'store.busy') {
      throw new OrchestratorError('run.concurrent-conflict', 3);
    }
    throw new OrchestratorError('store.initialization-invalid');
  }
  return root;
}

export async function openWritableRunStore(path) {
  return openExistingRunStore(path, {allowActiveWriter: true});
}

export async function withRunLock(root, runId, operation) {
  if (!ID_PATTERN.test(runId)) throw new OrchestratorError('run.id-invalid');
  const lockPath = join(root, 'locks', runId);
  let handle;
  try {
    handle = await open(lockPath, 'wx', 0o600);
  } catch (error) {
    if (error?.code === 'EEXIST') throw new OrchestratorError('run.concurrent-conflict', 3);
    throw new OrchestratorError('store.lock-failed');
  }
  try {
    return await operation();
  } finally {
    await handle.close().catch(() => {});
    await unlink(lockPath).catch(() => {});
  }
}

export async function storeObject(root, bytes) {
  const digest = digestBytes(bytes);
  const path = join(root, 'objects', digest.slice('sha256:'.length));
  await atomicImmutableWrite(root, path, bytes);
  return Object.freeze({digest, size: bytes.length});
}

export async function storeRecord(root, value) {
  return storeObject(root, Buffer.from(stableStringify(value), 'utf8'));
}

export async function createRun(root, runId, firstEvent) {
  return withRunLock(root, runId, async () => {
    const runDirectory = join(root, 'runs', runId);
    try {
      await mkdir(runDirectory);
    } catch (error) {
      if (error?.code === 'EEXIST') throw new OrchestratorError('run.already-exists', 3);
      throw new OrchestratorError('store.write-failed');
    }
    const digest = digestRecord(firstEvent);
    const name = `000000-${digest.slice('sha256:'.length)}.json`;
    try {
      await atomicImmutableWrite(root, join(runDirectory, name), Buffer.from(stableStringify(firstEvent), 'utf8'));
    } catch (error) {
      await rm(runDirectory, {recursive: false, force: true}).catch(() => {});
      throw error;
    }
    return digest;
  });
}

export async function appendEventLocked(root, runId, event) {
  const {events} = await readRun(root, runId);
  if (event.sequence !== events.length || event.previousEventDigest !== digestRecord(events.at(-1))) {
    throw new OrchestratorError('run.concurrent-conflict', 3);
  }
  const digest = digestRecord(event);
  const name = `${String(event.sequence).padStart(6, '0')}-${digest.slice('sha256:'.length)}.json`;
  await atomicImmutableWrite(root, join(root, 'runs', runId, name), Buffer.from(stableStringify(event), 'utf8'));
  return digest;
}
