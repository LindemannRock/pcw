/** @copyright Copyright (c) 2026 LindemannRock */
import {mkdir, rm, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {
  buildSuiteCheckpoint,
  computeTransitionDigest,
  evaluateExpectationSet,
  verifyExpectedCheckpoint,
} from '@proof-carrying-workflows/suite-store';
import {inspectSuiteStore} from '@proof-carrying-workflows/suite-store/inspection';
import {observeCommittedTransition} from '@proof-carrying-workflows/suite-store/observation';
import {
  initializeSuiteStore,
  registerSuiteClaim,
  registerSuiteTransition,
} from '@proof-carrying-workflows/suite-store/store';
import {digestRecord} from './digests.mjs';
import {asSuiteGovernanceScenarioError, SuiteGovernanceScenarioError} from './errors.mjs';
import {
  assertRepositoryUnchanged,
  captureCleanRepositoryFingerprint,
  gitForDisposable,
} from './git-support.mjs';
import {throwIfAborted, withOwnedTemporaryRoot} from './owned-root.mjs';

const STORE_ID = 'pcw-base-fanout-scenario';
const GIT_ENVIRONMENT = Object.freeze({
  GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z',
  GIT_AUTHOR_EMAIL: 'scenario@example.invalid',
  GIT_AUTHOR_NAME: 'PCW Scenario',
  GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
  GIT_COMMITTER_EMAIL: 'scenario@example.invalid',
  GIT_COMMITTER_NAME: 'PCW Scenario',
});

async function createRepository(path, files, message) {
  await mkdir(path);
  await gitForDisposable(path, ['init', '--quiet', '--initial-branch=main']);
  for (const [name, contents] of Object.entries(files)) {
    await mkdir(dirname(join(path, name)), {recursive: true});
    await writeFile(join(path, name), contents);
  }
  await gitForDisposable(path, ['add', '--all']);
  await gitForDisposable(path, ['commit', '--quiet', '-m', message], GIT_ENVIRONMENT);
  return gitForDisposable(path, ['rev-parse', 'HEAD']);
}

async function commitFile(repository, path, contents, message) {
  await mkdir(dirname(join(repository, path)), {recursive: true});
  await writeFile(join(repository, path), contents);
  await gitForDisposable(repository, ['add', '--all']);
  await gitForDisposable(repository, ['commit', '--quiet', '-m', message], GIT_ENVIRONMENT);
  return gitForDisposable(repository, ['rev-parse', 'HEAD']);
}

function expectationSet(checkpointDigest) {
  return {
    format: 'proof-carrying-workflows.suite-expectation-set',
    version: '2',
    expectationSetId: 'base-fanout-mechanics-required',
    checkpointDigest,
    expectations: [{targetId: 'consumer', workflowId: 'scenario-governance', claimId: 'base-fanout-current'}],
  };
}

async function checkpointAndEvaluate(storePath, retainedDigest) {
  const state = await inspectSuiteStore({storePath});
  const checkpoint = buildSuiteCheckpoint(state);
  verifyExpectedCheckpoint(checkpoint.checkpoint, retainedDigest);
  return {checkpoint, evaluation: evaluateExpectationSet(expectationSet(retainedDigest), state)};
}

function retainedDigest(testHooks, phase, digest) {
  return testHooks?.retainCheckpoint?.({phase, digest}) ?? digest;
}

async function runDisposableBaseFanoutScenarioInternal({temporaryParent, signal, testHooks} = {}) {
  const stagedReport = await withOwnedTemporaryRoot({temporaryParent, signal}, async (ownedRoot) => {
    const base = join(ownedRoot, 'base-target');
    const consumer = join(ownedRoot, 'consumer-target');
    const storePath = join(ownedRoot, 'suite-store');
    const baseInitial = await createRepository(base, {
      'README.md': 'Base fixture\n',
      'src/shared.mjs': 'export const shared = 1;\n',
    }, 'base initial');
    const consumerInitial = await createRepository(consumer, {
      'src/consumer.mjs': 'export const consumer = true;\n',
    }, 'consumer initial');
    const consumerBefore = await captureCleanRepositoryFingerprint(consumer);
    await initializeSuiteStore({storePath, storeId: STORE_ID, targetPaths: [base, consumer]});

    const baseObservation = await observeCommittedTransition({
      targetId: 'base', repositoryPath: base, baselineRevision: baseInitial, resultRevision: baseInitial,
    });
    const consumerObservation = await observeCommittedTransition({
      targetId: 'consumer', repositoryPath: consumer, baselineRevision: consumerInitial, resultRevision: consumerInitial,
    });
    await registerSuiteTransition({storePath, transition: baseObservation});
    await registerSuiteTransition({storePath, transition: consumerObservation});
    await registerSuiteClaim({storePath, claim: {
      format: 'proof-carrying-workflows.suite-claim',
      version: '2',
      claimId: 'base-fanout-current',
      workflowId: 'scenario-governance',
      subject: {targetId: 'consumer', snapshot: consumerObservation.capture.repositoryState.resultSnapshot},
      state: 'current',
      basis: {
        authorityDigest: digestRecord({fixture: 'base-fanout-mechanics', version: '1'}),
        recordInputs: [{id: 'scenario-consumer-baseline', digest: digestRecord({consumerInitial})}],
        evidence: [
          {id: 'scenario-base-observation', digest: computeTransitionDigest(baseObservation)},
          {id: 'scenario-consumer-observation', digest: computeTransitionDigest(consumerObservation)},
        ],
        supportingRun: null,
      },
      dependencies: [
        {
          targetId: 'base',
          sourceSnapshot: baseObservation.capture.repositoryState.resultSnapshot,
          selectors: [{kind: 'glob', value: 'src/**'}],
        },
        {
          targetId: 'consumer',
          sourceSnapshot: consumerObservation.capture.repositoryState.resultSnapshot,
          selectors: [{kind: 'glob', value: 'src/**'}],
        },
      ],
      previousClaimDigest: null,
    }});

    const baseUnrelated = await commitFile(base, 'README.md', 'Base fixture documentation\n', 'base unrelated');
    const unrelatedTransition = await observeCommittedTransition({
      targetId: 'base', repositoryPath: base, baselineRevision: baseInitial, resultRevision: baseUnrelated,
    });
    await registerSuiteTransition({storePath, transition: unrelatedTransition});
    const unrelatedCheckpoint = buildSuiteCheckpoint(await inspectSuiteStore({storePath}));
    const expectedUnrelatedDigest = retainedDigest(testHooks, 'unrelated', unrelatedCheckpoint.digest);
    const unrelated = await checkpointAndEvaluate(storePath, expectedUnrelatedDigest);
    if (unrelated.evaluation.results[0]?.status !== 'current') {
      throw new SuiteGovernanceScenarioError('scenario.unrelated-base-not-current', 4);
    }

    const baseMatching = await commitFile(base, 'src/shared.mjs', 'export const shared = 2;\n', 'base matching');
    const matchingTransition = await observeCommittedTransition({
      targetId: 'base', repositoryPath: base, baselineRevision: baseUnrelated, resultRevision: baseMatching,
    });
    await registerSuiteTransition({storePath, transition: matchingTransition});
    const matchingCheckpoint = buildSuiteCheckpoint(await inspectSuiteStore({storePath}));
    const expectedMatchingDigest = retainedDigest(testHooks, 'matching', matchingCheckpoint.digest);

    assertRepositoryUnchanged(consumerBefore, await captureCleanRepositoryFingerprint(consumer));
    await rm(base, {recursive: true});
    await rm(consumer, {recursive: true});
    await testHooks?.afterTargetsRemoved?.({storePath});
    throwIfAborted(signal);
    const matching = await checkpointAndEvaluate(storePath, expectedMatchingDigest);
    if (
      matching.evaluation.results[0]?.status !== 'invalidated' ||
      matching.evaluation.results[0]?.invalidations[0]?.relationship !== 'cross-target'
    ) throw new SuiteGovernanceScenarioError('scenario.matching-base-not-invalidated', 4);

    return {
      format: 'proof-carrying-workflows.suite-governance-fanout-report',
      version: '1',
      proof: 'suite-store-mechanics-only',
      result: 'mechanics-proven',
      domainCurrentness: 'not-asserted',
      consumer: {commit: consumerInitial, unchanged: true},
      base: {initialCommit: baseInitial, unrelatedCommit: baseUnrelated, matchingCommit: baseMatching},
      unrelated: {checkpointDigest: expectedUnrelatedDigest, evaluation: unrelated.evaluation},
      matching: {checkpointDigest: expectedMatchingDigest, evaluation: matching.evaluation},
      offlineVerification: {targetsRemovedBeforeFinalEvaluation: true, targetAccessed: false},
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

export async function runDisposableBaseFanoutScenario(options) {
  try {
    return await runDisposableBaseFanoutScenarioInternal(options);
  } catch (error) {
    throw asSuiteGovernanceScenarioError(error);
  }
}
