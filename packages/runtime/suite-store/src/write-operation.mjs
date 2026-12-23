/** @copyright Copyright (c) 2026 LindemannRock */
import {randomBytes} from 'node:crypto';
import {constants as fsConstants} from 'node:fs';
import {link, lstat, open, unlink} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {EVENT_FORMAT, MAX_OBJECT_BYTES, VERSION} from './constants.mjs';
import {digestBytes, digestRecord} from './digests.mjs';
import {buildSuiteCheckpoint} from './evaluation.mjs';
import {SuiteStoreError} from './errors.mjs';
import {syncDirectory} from './durability.mjs';
import {readSafeRegularFile} from './safe-read.mjs';
import {readSuiteStore} from './store-read.mjs';
import {verifySuiteLedger} from './verification.mjs';

export async function atomicImmutableWrite(root, finalPath, bytes, {
  unlinkFile = unlink,
  synchronizeDirectory = syncDirectory,
} = {}) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_OBJECT_BYTES) throw new SuiteStoreError('store.object-too-large');
  const temporary = join(root, 'tmp', `write-${randomBytes(16).toString('hex')}`);
  let created = false;
  let temporaryCreated = false;
  try {
    const handle = await open(temporary, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0), 0o600);
    temporaryCreated = true;
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await link(temporary, finalPath);
      created = true;
      await synchronizeDirectory(dirname(finalPath));
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      const stats = await lstat(finalPath).catch(() => null);
      if (stats === null || !stats.isFile() || stats.isSymbolicLink() || !(await readSafeRegularFile(finalPath, 'store.immutable-conflict')).equals(bytes)) {
        throw new SuiteStoreError('store.immutable-conflict', 3);
      }
    }
  } catch (error) {
    if (created) {
      try {
        await unlinkFile(finalPath);
        await synchronizeDirectory(dirname(finalPath));
        created = false;
      } catch {
        const cleanupError = new SuiteStoreError('store.rollback-cleanup-failed', 5);
        cleanupError.published = true;
        cleanupError.publishedPath = finalPath;
        throw cleanupError;
      }
    }
    throw error;
  } finally {
    if (temporaryCreated) {
      try {
        await unlinkFile(temporary);
        await synchronizeDirectory(dirname(temporary));
      } catch {
        const cleanupError = new SuiteStoreError('store.temporary-cleanup-failed', 5);
        cleanupError.published = created;
        cleanupError.publishedPath = created ? finalPath : null;
        throw cleanupError;
      }
    }
  }
  return created;
}

export async function acquireLock(root) {
  const path = join(root, 'locks', 'write');
  let handle;
  let created = false;
  try {
    handle = await open(path, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0), 0o600);
    created = true;
    await handle.writeFile('pcw suite-store writer\n');
    await handle.sync();
    await syncDirectory(dirname(path));
  } catch (error) {
    let cleanupFailed = false;
    try { await handle?.close(); } catch { cleanupFailed = true; }
    if (created) {
      try {
        await unlink(path);
        await syncDirectory(dirname(path));
      } catch {
        cleanupFailed = true;
      }
    }
    if (cleanupFailed) throw new SuiteStoreError('store.lock-cleanup-failed', 5);
    if (error?.code === 'EEXIST') throw new SuiteStoreError('store.concurrent-conflict', 3);
    throw new SuiteStoreError('store.lock-failed');
  }
  return {path, handle};
}

export async function releaseLock(lock, {unlinkFile = unlink, synchronizeDirectory = syncDirectory} = {}) {
  let failed = false;
  try { await lock.handle.close(); } catch { failed = true; }
  try {
    await unlinkFile(lock.path);
    await synchronizeDirectory(dirname(lock.path));
  } catch {
    failed = true;
  }
  if (failed) throw new SuiteStoreError('store.lock-cleanup-failed', 5);
}

export async function appendSuiteRecord({storePath, type, record, additionalObjects = [], expectedCheckpoint}) {
  const initial = await readSuiteStore(storePath);
  const lock = await acquireLock(initial.root);
  const createdObjects = [];
  let eventCreated = false;
  try {
    const current = await readSuiteStore(initial.root, {allowActiveWriter: true});
    if (current.state.ledgerHeadDigest !== initial.state.ledgerHeadDigest) throw new SuiteStoreError('store.concurrent-conflict', 3);
    if (expectedCheckpoint !== undefined && buildSuiteCheckpoint(current.state).digest !== expectedCheckpoint) {
      throw new SuiteStoreError('store.checkpoint-mismatch', 3);
    }
    const recordBytes = Buffer.from(stableStringify(record), 'utf8');
    const allObjects = [{bytes: recordBytes}, ...additionalObjects];
    const candidateObjects = new Map(current.objectBytesByDigest);
    for (const entry of allObjects) {
      if (entry === null || typeof entry !== 'object' || !Buffer.isBuffer(entry.bytes)) throw new SuiteStoreError('store.object-input-invalid');
      const digest = digestBytes(entry.bytes);
      if (entry.expectedDigest !== undefined && entry.expectedDigest !== digest) throw new SuiteStoreError('store.object-digest-mismatch');
      const path = join(current.root, 'objects', digest.slice('sha256:'.length));
      try {
        if (await atomicImmutableWrite(current.root, path, entry.bytes)) createdObjects.push(path);
      } catch (error) {
        if (error?.published === true && error.publishedPath === path) createdObjects.push(path);
        throw error;
      }
      candidateObjects.set(digest, entry.bytes);
    }
    const recordReference = {digest: digestBytes(recordBytes), size: recordBytes.length};
    const field = type === 'transition-registered' ? 'transition' : type === 'claim-registered' ? 'claim' : type === 'run-imported' ? 'run' : null;
    if (field === null) throw new SuiteStoreError('store.event-type-invalid');
    const event = {
      format: EVENT_FORMAT,
      version: VERSION,
      sequence: current.events.length,
      previousEventDigest: current.state.ledgerHeadDigest,
      type,
      payload: {[field]: recordReference},
    };
    const next = verifySuiteLedger(current.manifest, [...current.events, event], candidateObjects);
    const receipt = expectedCheckpoint === undefined ? {} : {checkpointDigest: buildSuiteCheckpoint(next).digest};
    const eventBytes = Buffer.from(stableStringify(event), 'utf8');
    const eventDigest = digestRecord(event);
    const name = `${String(event.sequence).padStart(12, '0')}-${eventDigest.slice('sha256:'.length)}.json`;
    const eventPath = join(current.root, 'ledger', name);
    try {
      eventCreated = await atomicImmutableWrite(current.root, eventPath, eventBytes);
    } catch (error) {
      if (error?.published === true && error.publishedPath === eventPath) eventCreated = true;
      throw error;
    }
    if (!eventCreated) throw new SuiteStoreError('store.concurrent-conflict', 3);
    return Object.freeze({sequence: event.sequence, eventDigest, record: recordReference, ...receipt});
  } catch (error) {
    if (!eventCreated) {
      let cleanupFailed = false;
      for (const path of createdObjects.reverse()) {
        try {
          await unlink(path);
          await syncDirectory(dirname(path));
        } catch {
          cleanupFailed = true;
        }
      }
      if (cleanupFailed) throw new SuiteStoreError('store.rollback-cleanup-failed', 5);
    }
    throw error;
  } finally {
    try {
      await releaseLock(lock);
    } catch {
      throw new SuiteStoreError(eventCreated ? 'store.post-publication-cleanup-failed' : 'store.lock-cleanup-failed', 5);
    }
  }
}
