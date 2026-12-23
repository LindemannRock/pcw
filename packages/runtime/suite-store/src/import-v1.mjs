/** @copyright Copyright (c) 2026 LindemannRock */
import {readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {verifyRunHistory} from '@proof-carrying-workflows/orchestrator/verification';
import {IMPORTED_RUN_FORMAT, VERSION} from './constants.mjs';
import {validateImportedRun, validateImportAuthority} from './contracts.mjs';
import {digestBytes} from './digests.mjs';
import {SuiteStoreError} from './errors.mjs';
import {assertPathNonOverlap, canonicalExistingDirectory} from './path-safety.mjs';
import {readSafeRegularFile} from './safe-read.mjs';
import {openExistingSuiteStore} from './store-read.mjs';
import {appendSuiteRecord} from './write-operation.mjs';

async function safeDirectory(path, code) {
  return canonicalExistingDirectory(path, code);
}

async function readSourceRun(sourceStorePath, runId) {
  const sourceRoot = await safeDirectory(sourceStorePath, 'import.source-store-unsafe');
  const layout = (await readdir(sourceRoot)).sort();
  const expected = ['locks', 'objects', 'runs', 'tmp'];
  if (layout.length !== expected.length || layout.some((name, index) => name !== expected[index])) throw new SuiteStoreError('import.source-layout-invalid');
  for (const name of expected) await safeDirectory(join(sourceRoot, name), 'import.source-layout-unsafe');
  if ((await readdir(join(sourceRoot, 'locks'))).length !== 0 || (await readdir(join(sourceRoot, 'tmp'))).length !== 0) {
    throw new SuiteStoreError('import.source-busy');
  }
  const runDirectory = await safeDirectory(join(sourceRoot, 'runs', runId), 'import.source-run-unsafe');
  const names = (await readdir(runDirectory)).sort();
  if (names.length === 0) throw new SuiteStoreError('import.source-run-empty');
  const events = [];
  const eventReferences = [];
  const additionalObjects = [];
  for (let sequence = 0; sequence < names.length; sequence += 1) {
    const match = /^(\d{6})-([0-9a-f]{64})\.json$/u.exec(names[sequence]);
    if (match === null || Number(match[1]) !== sequence) throw new SuiteStoreError('import.source-event-layout');
    const bytes = await readSafeRegularFile(join(runDirectory, names[sequence]), 'import.source-event-unsafe');
    const digest = digestBytes(bytes);
    if (digest !== `sha256:${match[2]}`) throw new SuiteStoreError('import.source-event-tampered');
    let event;
    try { event = JSON.parse(bytes.toString('utf8')); } catch { throw new SuiteStoreError('import.source-event-invalid'); }
    if (stableStringify(event) !== bytes.toString('utf8')) throw new SuiteStoreError('import.source-event-noncanonical');
    events.push(event);
    eventReferences.push({sequence, sourceName: names[sequence], digest, size: bytes.length});
    additionalObjects.push({bytes, expectedDigest: digest});
  }
  const objectDigests = new Set();
  for (const event of events) {
    for (const value of Object.values(event.payload ?? {})) {
      if (value !== null && typeof value === 'object' && /^sha256:[0-9a-f]{64}$/u.test(value.digest ?? '')) objectDigests.add(value.digest);
    }
  }
  const objectReferences = [];
  const sourceObjects = new Map();
  for (const digest of [...objectDigests].sort()) {
    const bytes = await readSafeRegularFile(join(sourceRoot, 'objects', digest.slice('sha256:'.length)), 'import.source-object-unsafe');
    if (digestBytes(bytes) !== digest) throw new SuiteStoreError('import.source-object-tampered');
    sourceObjects.set(digest, bytes);
    objectReferences.push({digest, size: bytes.length});
    additionalObjects.push({bytes, expectedDigest: digest});
  }
  let summary;
  try { summary = verifyRunHistory(events, sourceObjects); } catch { throw new SuiteStoreError('import.source-run-invalid'); }
  return {summary, eventReferences, objectReferences, additionalObjects};
}

export async function prepareRunImport({storePath, sourceStorePath, runId, targetId, mappingAuthority}) {
  await openExistingSuiteStore(storePath);
  await assertPathNonOverlap(storePath, sourceStorePath, 'import.store-overlap');
  const authority = validateImportAuthority(mappingAuthority);
  if (authority.sourceRunId !== runId || authority.targetId !== targetId) throw new SuiteStoreError('import.authority-mismatch');
  const source = await readSourceRun(sourceStorePath, runId);
  if (
    source.summary.runId !== runId ||
    source.summary.headEventDigest !== authority.sourceHeadDigest ||
    source.summary.baselineSnapshot !== authority.targetSnapshot
  ) throw new SuiteStoreError('import.authority-mismatch');
  const record = validateImportedRun({
    format: IMPORTED_RUN_FORMAT,
    version: VERSION,
    runId,
    targetId,
    snapshot: authority.targetSnapshot,
    headDigest: authority.sourceHeadDigest,
    mappingAuthority: authority,
    events: source.eventReferences,
    objects: source.objectReferences,
  });
  return {record, additionalObjects: source.additionalObjects, summary: source.summary};
}

export async function importOrchestratorV1Run(options) {
  const {record, additionalObjects} = await prepareRunImport(options);
  const {storePath} = options;
  return appendSuiteRecord({
    storePath,
    type: 'run-imported',
    record,
    additionalObjects,
  });
}
