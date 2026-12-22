/** @copyright Copyright (c) 2026 LindemannRock */
import {openExistingRunStore, readReferencedObjects, readRun} from './store-read.mjs';
import {verifyRunHistory} from './verification.mjs';

export async function inspectRun({storePath, runId}) {
  const root = await openExistingRunStore(storePath);
  const {events} = await readRun(root, runId);
  return verifyRunHistory(events, await readReferencedObjects(root, events));
}

export async function verifyStoredRun(options) {
  return inspectRun(options);
}

/** Return the verified submitted result reference without reading or exposing bytes. */
export async function inspectRunResultReference({storePath, runId}) {
  const root = await openExistingRunStore(storePath);
  const {events} = await readRun(root, runId);
  verifyRunHistory(events, await readReferencedObjects(root, events));
  const submitted = events.find((event) => event.type === 'submitted');
  if (submitted === undefined) return null;
  return Object.freeze({...submitted.payload.result});
}

/** Return the verified stored run-authority object reference without exposing bytes. */
export async function inspectRunAuthorityReference({storePath, runId}) {
  const root = await openExistingRunStore(storePath);
  const {events} = await readRun(root, runId);
  verifyRunHistory(events, await readReferencedObjects(root, events));
  return Object.freeze({...events[0].payload.authority});
}
