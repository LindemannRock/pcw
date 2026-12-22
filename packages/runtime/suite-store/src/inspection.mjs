/** @copyright Copyright (c) 2026 LindemannRock */
import {buildSuiteCheckpoint, evaluateExpectationSet} from './evaluation.mjs';
import {readSuiteStore} from './store-read.mjs';

export async function inspectSuiteStore({storePath}) {
  const {state} = await readSuiteStore(storePath);
  return state;
}

export async function createStoredSuiteCheckpoint({storePath}) {
  return buildSuiteCheckpoint(await inspectSuiteStore({storePath}));
}

export async function evaluateStoredExpectationSet({storePath, expectationSet}) {
  return evaluateExpectationSet(expectationSet, await inspectSuiteStore({storePath}));
}
