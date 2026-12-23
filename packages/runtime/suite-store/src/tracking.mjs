/** @copyright Copyright (c) 2026 LindemannRock */
import {lstat} from 'node:fs/promises';
import {captureGitTransition, captureGitWorktreeRoot} from '@proof-carrying-workflows/git-adapter';
import {DIGEST_PATTERN, ID_PATTERN, TRANSITION_FORMAT, VERSION} from './constants.mjs';
import {createStoreManifest, validateTransition} from './contracts.mjs';
import {digestRecord} from './digests.mjs';
import {SuiteStoreError} from './errors.mjs';
import {buildSuiteCheckpoint} from './evaluation.mjs';
import {createSuiteStoreLayout, prepareNewSuiteStoreRoot} from './initialization.mjs';
import {assertPathNonOverlap} from './path-safety.mjs';
import {requirePrivateStorePlatform} from './safe-read.mjs';
import {readSuiteStore} from './store-read.mjs';
import {verifySuiteLedger} from './verification.mjs';
import {appendSuiteRecord} from './write-operation.mjs';

export async function inspectCheckout(repositoryPath) {
  const {repositoryState, changeSet} = await captureGitWorktreeRoot(repositoryPath);
  return {snapshot: repositoryState.resultSnapshot, changeCount: changeSet.changes.length};
}

export {reviewSuite, readReviewScope} from './review.mjs';

function confirm(plan, storePath, repositoryPath, apply) {
  // Physical paths bind this local confirmation, never the portable record.
  const previewDigest = digestRecord({version: '1', plan, storePath, repositoryPath});
  if (apply !== undefined && apply !== previewDigest) throw new SuiteStoreError('suite.preview-mismatch', 3);
  return {...plan, previewDigest};
}

export async function trackSuite({operation, storePath, storeId, repositoryPath, targetId, expected, apply}) {
  requirePrivateStorePlatform();
  const manifest = createStoreManifest(storeId);
  await assertPathNonOverlap(storePath, repositoryPath, 'suite.paths-unsafe');
  if (operation === 'init') {
    const existing = await lstat(storePath).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
    if (existing) throw new SuiteStoreError('suite.store-exists', 3);
    const root = await captureGitWorktreeRoot(repositoryPath);
    const preview = confirm({operation, storeId, snapshot: root.repositoryState.resultSnapshot}, storePath, repositoryPath, apply);
    if (apply === undefined) return {...preview, status: 'preview'};
    const checkpointDigest = buildSuiteCheckpoint(verifySuiteLedger(manifest, [], new Map())).digest;
    await prepareNewSuiteStoreRoot(storePath);
    await createSuiteStoreLayout(storePath, true, manifest);
    return {...preview, status: 'created', checkpointDigest};
  }

  if (operation !== 'observe' || typeof targetId !== 'string' || !ID_PATTERN.test(targetId) ||
      typeof expected !== 'string' || !DIGEST_PATTERN.test(expected)) throw new SuiteStoreError('suite.arguments');
  const {state, objectBytesByDigest} = await readSuiteStore(storePath);
  if (state.manifest.storeId !== storeId) throw new SuiteStoreError('store.id-mismatch');
  if (buildSuiteCheckpoint(state).digest !== expected) throw new SuiteStoreError('store.checkpoint-mismatch', 3);
  const current = await captureGitWorktreeRoot(repositoryPath);
  if (current.changeSet.changes.length) throw new SuiteStoreError('suite.dirty-target', 3);
  const head = current.provenance.baseline.commitObjectId;
  const prior = state.targetHeads.get(targetId);
  const from = prior ? JSON.parse(objectBytesByDigest.get(prior.transitionDigest)).capture.provenance.result.commitObjectId : head;
  const capture = await captureGitTransition({repositoryPath, baselineRevision: from, resultRevision: head});
  const transition = validateTransition({format: TRANSITION_FORMAT, version: VERSION, targetId, capture});
  const {baselineSnapshot, resultSnapshot} = capture.repositoryState;
  if ((prior && baselineSnapshot !== prior.snapshot) || resultSnapshot !== current.repositoryState.resultSnapshot) {
    throw new SuiteStoreError('suite.snapshot-mismatch', 3);
  }
  const action = !prior ? 'baseline' : prior.snapshot === resultSnapshot ? 'unchanged' : 'advance';
  const plan = {operation, storeId, targetId, action, previousCheckpoint: expected,
    from, head, baselineSnapshot, resultSnapshot, transitionDigest: digestRecord(transition),
    changes: capture.changeSet.changes};
  const preview = confirm(plan, storePath, repositoryPath, apply);
  if (action === 'unchanged') return {...preview, status: 'unchanged', checkpointDigest: expected};
  if (apply === undefined) return {...preview, status: 'preview'};
  const receipt = await appendSuiteRecord({storePath, type: 'transition-registered', record: transition, expectedCheckpoint: expected});
  return {...preview, status: 'recorded', checkpointDigest: receipt.checkpointDigest};
}
