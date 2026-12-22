/** @copyright Copyright (c) 2026 LindemannRock */
import {lstat, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {LAYOUT_ENTRIES, MAX_LEDGER_FILES, MAX_OBJECT_BYTES} from './constants.mjs';
import {validateStoreManifest} from './contracts.mjs';
import {digestBytes} from './digests.mjs';
import {SuiteStoreError} from './errors.mjs';
import {assertPrivateOwnedDirectory, readSafeRegularFile} from './safe-read.mjs';
import {verifySuiteLedger} from './verification.mjs';

async function safeDirectory(path, code) {
  return assertPrivateOwnedDirectory(path, code);
}

async function safeRegularFile(path, code) {
  const stats = await lstat(path).catch(() => null);
  if (stats === null || !stats.isFile() || stats.isSymbolicLink()) throw new SuiteStoreError(code, 4);
  return stats;
}

export async function openExistingSuiteStore(path, {allowActiveWriter = false} = {}) {
  const root = await assertPrivateOwnedDirectory(path, 'store.path-unsafe');
  const entries = (await readdir(root)).sort();
  if (entries.length !== LAYOUT_ENTRIES.length || entries.some((entry, index) => entry !== LAYOUT_ENTRIES[index])) {
    throw new SuiteStoreError('store.layout-invalid', 4);
  }
  for (const name of ['ledger', 'locks', 'objects', 'tmp']) await safeDirectory(join(root, name), 'store.layout-unsafe');
  await safeRegularFile(join(root, 'manifest.json'), 'store.manifest-unsafe');
  const locks = (await readdir(join(root, 'locks'))).sort();
  const temporary = (await readdir(join(root, 'tmp'))).sort();
  if (locks.some((name) => name !== 'write')) throw new SuiteStoreError('store.lock-layout-invalid', 4);
  if (!allowActiveWriter && locks.length !== 0) throw new SuiteStoreError('store.busy', 4);
  if (!allowActiveWriter && temporary.length !== 0) throw new SuiteStoreError('store.partial-write', 4);
  if (allowActiveWriter && locks.length === 0 && temporary.length !== 0) throw new SuiteStoreError('store.partial-write', 4);
  return root;
}

export async function readSuiteStore(path, options = {}) {
  const root = await openExistingSuiteStore(path, options);
  const manifestBytes = await readSafeRegularFile(join(root, 'manifest.json'), 'store.manifest-unsafe');
  let manifest;
  try {
    manifest = validateStoreManifest(JSON.parse(manifestBytes.toString('utf8')));
  } catch {
    throw new SuiteStoreError('store.manifest-invalid', 4);
  }
  if (stableStringify(manifest) !== manifestBytes.toString('utf8')) throw new SuiteStoreError('store.manifest-noncanonical', 4);

  const objectBytesByDigest = new Map();
  const objectNames = (await readdir(join(root, 'objects'))).sort();
  for (const name of objectNames) {
    if (!/^[0-9a-f]{64}$/u.test(name)) throw new SuiteStoreError('store.object-layout-invalid', 4);
    const path = join(root, 'objects', name);
    const stats = await safeRegularFile(path, 'store.object-layout-unsafe');
    if (stats.size > MAX_OBJECT_BYTES) throw new SuiteStoreError('store.object-too-large', 4);
    const bytes = await readSafeRegularFile(path, 'store.object-layout-unsafe');
    const digest = `sha256:${name}`;
    if (digestBytes(bytes) !== digest) throw new SuiteStoreError('store.object-invalid', 4);
    objectBytesByDigest.set(digest, bytes);
  }

  const names = (await readdir(join(root, 'ledger'))).sort();
  if (names.length > MAX_LEDGER_FILES) throw new SuiteStoreError('store.ledger-too-large', 4);
  const events = [];
  for (let sequence = 0; sequence < names.length; sequence += 1) {
    const match = /^(\d{12})-([0-9a-f]{64})\.json$/u.exec(names[sequence]);
    if (match === null || Number(match[1]) !== sequence) throw new SuiteStoreError('store.ledger-layout-invalid', 4);
    const path = join(root, 'ledger', names[sequence]);
    await safeRegularFile(path, 'store.ledger-layout-unsafe');
    const bytes = await readSafeRegularFile(path, 'store.ledger-layout-unsafe');
    if (digestBytes(bytes) !== `sha256:${match[2]}`) throw new SuiteStoreError('store.ledger-event-tampered', 4);
    let event;
    try { event = JSON.parse(bytes.toString('utf8')); } catch { throw new SuiteStoreError('store.ledger-event-invalid', 4); }
    if (stableStringify(event) !== bytes.toString('utf8')) throw new SuiteStoreError('store.ledger-event-noncanonical', 4);
    events.push(event);
  }
  const state = verifySuiteLedger(manifest, events, objectBytesByDigest);
  return Object.freeze({root, manifest, events, objectBytesByDigest, state});
}
