/** @copyright Copyright (c) 2026 LindemannRock */
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {
  validateExpectationSet,
  verifyExpectedCheckpoint,
} from '@proof-carrying-workflows/suite-store';
import {
  createStoredSuiteCheckpoint,
  evaluateStoredExpectationSet,
} from '@proof-carrying-workflows/suite-store/inspection';
import {SuiteGovernanceScenarioError} from './errors.mjs';
import {historicalExpectations} from './policy.mjs';

export function buildHistoricalExpectationSet(checkpointDigest) {
  return validateExpectationSet({
    format: 'proof-carrying-workflows.suite-expectation-set',
    version: '2',
    expectationSetId: 'pcw-historical-mechanics-required',
    checkpointDigest,
    expectations: historicalExpectations(),
  });
}

export async function verifyHistoricalScenarioStore({
  storePath,
  expectedCheckpointDigest,
  expectationSet = buildHistoricalExpectationSet(expectedCheckpointDigest),
}) {
  const checkpoint = await createStoredSuiteCheckpoint({storePath});
  verifyExpectedCheckpoint(checkpoint.checkpoint, expectedCheckpointDigest);
  const normalized = validateExpectationSet(expectationSet);
  if (
    normalized.checkpointDigest !== expectedCheckpointDigest ||
    stableStringify(normalized.expectations) !== stableStringify(historicalExpectations())
  ) throw new SuiteGovernanceScenarioError('scenario.expectations-substituted', 4);
  const evaluation = await evaluateStoredExpectationSet({storePath, expectationSet: normalized});
  return Object.freeze({
    checkpointDigest: checkpoint.digest,
    expectedCheckpointMatched: true,
    targetAccessed: false,
    evaluation,
  });
}
