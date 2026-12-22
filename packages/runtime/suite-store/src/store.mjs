/** @copyright Copyright (c) 2026 LindemannRock */
import {lstat, readdir} from 'node:fs/promises';
import {createStoreManifest, validateClaim, validateTransition} from './contracts.mjs';
import {SuiteStoreError} from './errors.mjs';
import {createSuiteStoreLayout, prepareNewSuiteStoreRoot} from './initialization.mjs';
import {assertPathNonOverlap, canonicalProspectiveDirectory} from './path-safety.mjs';
import {assertPrivateOwnedDirectory, requirePrivateStorePlatform} from './safe-read.mjs';
import {openExistingSuiteStore, readSuiteStore} from './store-read.mjs';
import {appendSuiteRecord} from './write-operation.mjs';

export async function initializeSuiteStore({storePath, storeId, targetPaths = []}) {
  requirePrivateStorePlatform();
  if (!Array.isArray(targetPaths)) throw new SuiteStoreError('store.target-paths-invalid');
  const manifest = createStoreManifest(storeId);
  for (const targetPath of targetPaths) await assertPathNonOverlap(storePath, targetPath);
  const root = await canonicalProspectiveDirectory(storePath, 'store.path-unsafe');
  const existing = await lstat(root).catch((error) => error?.code === 'ENOENT' ? null : Promise.reject(error));
  if (existing === null) {
    await prepareNewSuiteStoreRoot(root);
    await createSuiteStoreLayout(root, true, manifest);
    return root;
  }
  await assertPrivateOwnedDirectory(root, 'store.path-unsafe');
  const entries = await readdir(root);
  if (entries.length === 0) {
    await createSuiteStoreLayout(root, false, manifest);
    return root;
  }
  await openExistingSuiteStore(root);
  const existingStore = await readSuiteStore(root);
  if (existingStore.manifest.storeId !== storeId) throw new SuiteStoreError('store.id-mismatch');
  return root;
}

export async function registerSuiteTransition({storePath, transition}) {
  const normalized = validateTransition(transition);
  return appendSuiteRecord({storePath, type: 'transition-registered', record: normalized});
}

export async function registerSuiteClaim({storePath, claim}) {
  const normalized = validateClaim(claim);
  return appendSuiteRecord({storePath, type: 'claim-registered', record: normalized});
}
