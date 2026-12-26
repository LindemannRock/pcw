/** @copyright Copyright (c) 2026 LindemannRock */
import {join} from 'node:path';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {
  computeTransitionDigest,
  verifyExpectedCheckpoint,
} from '@proof-carrying-workflows/suite-store';
import {createStoredSuiteCheckpoint} from '@proof-carrying-workflows/suite-store/inspection';
import {observeCommittedTransition} from '@proof-carrying-workflows/suite-store/observation';
import {
  initializeSuiteStore,
  registerSuiteClaim,
  registerSuiteTransition,
} from '@proof-carrying-workflows/suite-store/store';
import {digestRecord} from './digests.mjs';
import {asSuiteGovernanceScenarioError, SuiteGovernanceScenarioError} from './errors.mjs';
import {
  assertBaselineAncestor,
  assertRepositoryUnchanged,
  captureCleanRepositoryFingerprint,
  resolveExactCommit,
  resolveRepository,
} from './git-support.mjs';
import {
  buildHistoricalExpectationSet,
  verifyHistoricalScenarioStore,
} from './offline.mjs';
import {
  assertExternalTemporaryParent,
  throwIfAborted,
  withOwnedTemporaryRoot,
} from './owned-root.mjs';
import {
  computeSelfGovernanceScenarioPolicyDigest,
  getSelfGovernanceScenarioPolicy,
  validateSelfGovernanceScenarioPolicy,
} from './policy.mjs';

const STORE_ID = 'pcw-self-governance-scenario';
const EXPECTED_STATUSES = Object.freeze({
  'architecture-current': 'invalidated',
  'package-boundaries-current': 'invalidated',
  'test-baseline-current': 'invalidated',
  'workflow-catalog-current': 'current',
});

function claimForAssertion({assertion, policyDigest, baselineCommit, baselineTransition}) {
  return {
    format: 'proof-carrying-workflows.suite-claim',
    version: '2',
    claimId: assertion.claimId,
    workflowId: 'scenario-governance',
    subject: {targetId: 'pcw', snapshot: baselineTransition.capture.repositoryState.resultSnapshot},
    state: 'current',
    basis: {
      authorityDigest: policyDigest,
      recordInputs: [{id: 'scenario-baseline-commit', digest: digestRecord({baselineCommit})}],
      evidence: [{id: 'scenario-baseline-transition', digest: computeTransitionDigest(baselineTransition)}],
      supportingRun: null,
    },
    dependencies: [{
      targetId: 'pcw',
      sourceSnapshot: baselineTransition.capture.repositoryState.resultSnapshot,
      selectors: assertion.selectors,
    }],
    previousClaimDigest: null,
  };
}

function assertExpectedMechanics(evaluation) {
  if (evaluation.results.length !== Object.keys(EXPECTED_STATUSES).length) {
    throw new SuiteGovernanceScenarioError('scenario.result-count-unexpected', 4);
  }
  for (const result of evaluation.results) {
    if (EXPECTED_STATUSES[result.claimId] !== result.status) {
      throw new SuiteGovernanceScenarioError('scenario.historical-result-unexpected', 4);
    }
  }
}

function retainDigest(testHooks, phase, digest) {
  const retained = testHooks?.retainCheckpoint?.({phase, digest}) ?? digest;
  return retained;
}

async function runPcwSelfGovernanceScenarioInternal({
  repositoryPath,
  baselineRevision,
  currentRevision,
  temporaryParent,
  signal,
  policy = getSelfGovernanceScenarioPolicy(),
  testHooks,
}) {
  const normalizedPolicy = validateSelfGovernanceScenarioPolicy(policy);
  const repository = await resolveRepository(repositoryPath);
  const externalParent = await assertExternalTemporaryParent(repository, temporaryParent);
  const [baselineCommit, currentCommit] = await Promise.all([
    resolveExactCommit(repository, baselineRevision, 'scenario.baseline-revision-invalid'),
    resolveExactCommit(repository, currentRevision, 'scenario.current-revision-invalid'),
  ]);
  if (baselineCommit === currentCommit) throw new SuiteGovernanceScenarioError('scenario.transition-empty');
  const before = await captureCleanRepositoryFingerprint(repository);
  if (before.headCommit !== currentCommit) throw new SuiteGovernanceScenarioError('scenario.current-head-mismatch', 4);
  await assertBaselineAncestor(repository, baselineCommit, currentCommit);
  throwIfAborted(signal);

  const stagedReport = await withOwnedTemporaryRoot({temporaryParent: externalParent, signal}, async (ownedRoot) => {
    const storePath = join(ownedRoot, 'store');
    await initializeSuiteStore({storePath, storeId: STORE_ID, targetPaths: [repository]});
    const baselineTransition = await observeCommittedTransition({
      targetId: 'pcw',
      repositoryPath: repository,
      baselineRevision: baselineCommit,
      resultRevision: baselineCommit,
    });
    await registerSuiteTransition({storePath, transition: baselineTransition});
    const policyDigest = computeSelfGovernanceScenarioPolicyDigest(normalizedPolicy);
    for (const assertion of normalizedPolicy.assertions) {
      await registerSuiteClaim({
        storePath,
        claim: claimForAssertion({assertion, policyDigest, baselineCommit, baselineTransition}),
      });
    }

    const baselineCheckpoint = await createStoredSuiteCheckpoint({storePath});
    const retainedBaselineDigest = retainDigest(testHooks, 'baseline', baselineCheckpoint.digest);
    verifyExpectedCheckpoint(baselineCheckpoint.checkpoint, retainedBaselineDigest);
    const baselineOffline = await verifyHistoricalScenarioStore({
      storePath,
      expectedCheckpointDigest: retainedBaselineDigest,
    });
    if (baselineOffline.evaluation.status !== 'current') {
      throw new SuiteGovernanceScenarioError('scenario.baseline-not-current', 4);
    }

    await testHooks?.afterBaselineStored?.({repositoryPath: repository});
    throwIfAborted(signal);
    assertRepositoryUnchanged(before, await captureCleanRepositoryFingerprint(repository));

    const currentTransition = await observeCommittedTransition({
      targetId: 'pcw',
      repositoryPath: repository,
      baselineRevision: baselineCommit,
      resultRevision: currentCommit,
    });
    await registerSuiteTransition({storePath, transition: currentTransition});
    await testHooks?.afterCurrentCapture?.({repositoryPath: repository});
    const after = await captureCleanRepositoryFingerprint(repository);
    assertRepositoryUnchanged(before, after);
    throwIfAborted(signal);

    const currentCheckpoint = await createStoredSuiteCheckpoint({storePath});
    const retainedCurrentDigest = retainDigest(testHooks, 'current', currentCheckpoint.digest);
    const expectationSet = testHooks?.transformExpectationSet?.(
      buildHistoricalExpectationSet(retainedCurrentDigest),
    ) ?? buildHistoricalExpectationSet(retainedCurrentDigest);
    const currentOffline = await verifyHistoricalScenarioStore({
      storePath,
      expectedCheckpointDigest: retainedCurrentDigest,
      expectationSet,
    });
    assertExpectedMechanics(currentOffline.evaluation);
    await testHooks?.beforeFinalFingerprint?.({repositoryPath: repository, storePath});
    throwIfAborted(signal);
    const finalFingerprint = await captureCleanRepositoryFingerprint(repository);
    assertRepositoryUnchanged(before, finalFingerprint);

    return {
      format: 'proof-carrying-workflows.suite-governance-mechanics-report',
      version: '1',
      proof: 'suite-store-mechanics-only',
      result: 'mechanics-proven',
      targetId: 'pcw',
      domainCurrentness: 'not-asserted',
      certification: 'not-issued',
      repository: {
        headCommit: finalFingerprint.headCommit,
        indexDigest: finalFingerprint.indexDigest,
        statusDigest: finalFingerprint.statusDigest,
        unchanged: stableStringify(before) === stableStringify(finalFingerprint),
      },
      baseline: {
        commit: baselineCommit,
        snapshot: baselineTransition.capture.repositoryState.resultSnapshot,
        checkpointDigest: retainedBaselineDigest,
      },
      current: {
        commit: currentCommit,
        snapshot: currentTransition.capture.repositoryState.resultSnapshot,
        checkpointDigest: retainedCurrentDigest,
      },
      historicalAssertions: {
        meaning: normalizedPolicy.assertionMeaning,
        policyDigest,
        evaluation: currentOffline.evaluation,
      },
      offlineVerification: {
        expectedCheckpointMatched: currentOffline.expectedCheckpointMatched,
        targetAccessed: currentOffline.targetAccessed,
      },
      externalAnchor: {
        kind: 'simulated-task-local-retention',
        durable: false,
        maliciousStoreResistance: false,
      },
    };
  });

  return Object.freeze({
    ...stagedReport,
    cleanup: {ownedTemporaryRootRemoved: true, foreignPathsTouched: false},
  });
}

export async function runPcwSelfGovernanceScenario(options) {
  try {
    return await runPcwSelfGovernanceScenarioInternal(options);
  } catch (error) {
    throw asSuiteGovernanceScenarioError(error);
  }
}
