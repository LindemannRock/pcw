/** @copyright Copyright (c) 2026 LindemannRock */
import {constants as fsConstants} from 'node:fs';
import {open} from 'node:fs/promises';
import {dirname} from 'node:path';
import {SuiteStoreError} from './errors.mjs';
import {requirePrivateStorePlatform} from './safe-read.mjs';

export async function syncDirectory(path) {
  requirePrivateStorePlatform();
  const handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_DIRECTORY ?? 0) | (fsConstants.O_NOFOLLOW ?? 0));
  let failure = null;
  try {
    const stats = await handle.stat();
    if (!stats.isDirectory()) throw new SuiteStoreError('store.directory-sync-failed');
    await handle.sync();
  } catch (error) {
    failure = error instanceof SuiteStoreError ? error : new SuiteStoreError('store.directory-sync-failed');
  }
  try { await handle.close(); } catch { failure = new SuiteStoreError('store.directory-sync-failed'); }
  if (failure !== null) throw failure;
}

export async function syncParentDirectory(path) {
  return syncDirectory(dirname(path));
}
