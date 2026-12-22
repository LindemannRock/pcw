/** @copyright Copyright (c) 2026 LindemannRock */
import {constants as fsConstants} from 'node:fs';
import {mkdir, open, rmdir, unlink} from 'node:fs/promises';
import {basename, join} from 'node:path';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {syncDirectory, syncParentDirectory} from './durability.mjs';
import {SuiteStoreError} from './errors.mjs';
import {readSuiteStore} from './store-read.mjs';

const DEFAULT_OPERATIONS = Object.freeze({
  createDirectory: mkdir,
  openFile: open,
  readStore: readSuiteStore,
  removeDirectory: rmdir,
  synchronizeDirectory: syncDirectory,
  synchronizeParentDirectory: syncParentDirectory,
  unlinkFile: unlink,
});

const DEFAULT_NEW_ROOT_OPERATIONS = Object.freeze({
  createDirectory: mkdir,
  removeDirectory: rmdir,
  synchronizeParentDirectory: syncParentDirectory,
});

function normalizeLayoutError(error) {
  return error instanceof SuiteStoreError ? error : new SuiteStoreError('store.layout-failed');
}

function rollbackError(originalError, cleanupFailures) {
  const error = new SuiteStoreError('store.initialization-rollback-cleanup-failed', 5);
  error.originalCode = normalizeLayoutError(originalError).code;
  error.cleanupFailures = Object.freeze([...cleanupFailures]);
  return error;
}

export async function prepareNewSuiteStoreRoot(root, injectedOperations = {}) {
  const operations = {...DEFAULT_NEW_ROOT_OPERATIONS, ...injectedOperations};
  await operations.createDirectory(root, {mode: 0o700});
  try {
    await operations.synchronizeParentDirectory(root);
  } catch (error) {
    const cleanupFailures = [];
    try {
      await operations.removeDirectory(root);
    } catch {
      cleanupFailures.push('new-root-remove');
    }
    try {
      await operations.synchronizeParentDirectory(root);
    } catch {
      cleanupFailures.push('parent-directory-sync');
    }
    if (cleanupFailures.length > 0) throw rollbackError(error, cleanupFailures);
    throw normalizeLayoutError(error);
  }
  return root;
}

export async function createSuiteStoreLayout(root, removeRootOnFailure, manifest, injectedOperations = {}) {
  const operations = {...DEFAULT_OPERATIONS, ...injectedOperations};
  const created = [];
  let manifestCreated = false;
  try {
    for (const name of ['ledger', 'locks', 'objects', 'tmp']) {
      const path = join(root, name);
      await operations.createDirectory(path, {mode: 0o700});
      created.push(path);
    }
    await operations.synchronizeDirectory(root);
    const handle = await operations.openFile(
      join(root, 'manifest.json'),
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0),
      0o600,
    );
    manifestCreated = true;
    try {
      await handle.writeFile(stableStringify(manifest));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await operations.synchronizeDirectory(root);
    await operations.readStore(root);
  } catch (error) {
    const cleanupFailures = [];
    async function clean(stage, operation) {
      try {
        await operation();
      } catch {
        cleanupFailures.push(stage);
      }
    }
    if (manifestCreated) {
      await clean('manifest-unlink', () => operations.unlinkFile(join(root, 'manifest.json')));
    }
    for (const path of created.reverse()) {
      await clean(`layout-directory-remove:${basename(path)}`, () => operations.removeDirectory(path));
    }
    if (removeRootOnFailure) {
      await clean('new-root-remove', () => operations.removeDirectory(root));
      await clean('parent-directory-sync', () => operations.synchronizeParentDirectory(root));
    } else {
      await clean('existing-root-sync', () => operations.synchronizeDirectory(root));
    }
    if (cleanupFailures.length > 0) throw rollbackError(error, cleanupFailures);
    throw normalizeLayoutError(error);
  }
}
