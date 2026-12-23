/** @copyright Copyright (c) 2026 LindemannRock */
import {openExistingRunStore, readReferencedObjects, readRun} from './store-read.mjs';
import {verifyRunHistory} from './verification.mjs';

import {OrchestratorError} from './errors.mjs';
export {OrchestratorError};

async function inspectHistory({storePath, runId, expectedScopeDigest}) {
  const root = await openExistingRunStore(storePath);
  const {events} = await readRun(root, runId);
  const objects = await readReferencedObjects(root, events);
  const summary = verifyRunHistory(events, objects);
  if (expectedScopeDigest !== undefined &&
      JSON.parse(objects.get(events[0].payload.authority.digest)).domainAuthorityDigest !== expectedScopeDigest) {
    throw new OrchestratorError('run.scope-mismatch', 3);
  }
  return {summary, events};
}

export async function inspectRun(options) {
  return (await inspectHistory(options)).summary;
}

// Derive every handoff reference from the same verified history.
export async function inspectRunHandoff(options) {
  const {summary, events} = await inspectHistory(options);
  const validation = events.find(event => event.type === 'validated');
  return {
    ...summary,
    authorityDigest: events[0].payload.authority.digest,
    implementer: events.find(event => event.type === 'began')?.payload.implementer ?? null,
    validator: validation?.payload.validator ?? null,
    reportDigest: validation?.payload.report.digest ?? null,
  };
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
