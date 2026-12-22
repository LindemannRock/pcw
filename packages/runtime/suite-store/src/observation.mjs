/** @copyright Copyright (c) 2026 LindemannRock */
import {captureGitTransition} from '@proof-carrying-workflows/git-adapter';
import {TRANSITION_FORMAT, VERSION} from './constants.mjs';
import {validateTransition} from './contracts.mjs';
import {assertPathNonOverlap} from './path-safety.mjs';
import {initializeSuiteStore, registerSuiteTransition} from './store.mjs';

export async function observeCommittedTransition({targetId, repositoryPath, baselineRevision, resultRevision}) {
  const capture = await captureGitTransition({repositoryPath, baselineRevision, resultRevision});
  return validateTransition({format: TRANSITION_FORMAT, version: VERSION, targetId, capture});
}

export async function registerCommittedTransition({storePath, storeId, targetId, repositoryPath, baselineRevision, resultRevision}) {
  await assertPathNonOverlap(storePath, repositoryPath, 'store.target-overlap');
  await initializeSuiteStore({storePath, storeId, targetPaths: [repositoryPath]});
  const transition = await observeCommittedTransition({targetId, repositoryPath, baselineRevision, resultRevision});
  return registerSuiteTransition({storePath, transition});
}
