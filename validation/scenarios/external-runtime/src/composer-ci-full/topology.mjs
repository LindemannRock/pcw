/** @copyright Copyright (c) 2026 LindemannRock */
import {execFile} from 'node:child_process';
import {mkdir, mkdtemp, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';

import {buildCraftQualityGateClaimBundle} from '@proof-carrying-workflows/craft-plugin-quality-gate';
import {deriveCraftPluginTargetId} from '@proof-carrying-workflows/craft-plugin-suite-store';
import {buildSuiteCheckpoint, evaluateExpectationSet} from '@proof-carrying-workflows/suite-store';
import {inspectSuiteStore} from '@proof-carrying-workflows/suite-store/inspection';
import {observeCommittedTransition} from '@proof-carrying-workflows/suite-store/observation';
import {initializeSuiteStore, registerSuiteClaim, registerSuiteTransition} from '@proof-carrying-workflows/suite-store/store';

import {composerCiPilotSupport} from '../composer-ci/pilot.mjs';
import {runComposerCiFullPilot} from './pilot.mjs';

const execFileAsync = promisify(execFile);
const {cloneExact} = composerCiPilotSupport;
const GIT_ENV = Object.freeze({GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_AUTHOR_EMAIL: 'topology@example.invalid', GIT_AUTHOR_NAME: 'PCW Topology', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_EMAIL: 'topology@example.invalid', GIT_COMMITTER_NAME: 'PCW Topology', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_SYSTEM: '/dev/null', GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0', LANG: 'C', LC_ALL: 'C', PATH: '/usr/bin:/bin'});

async function git(path, args) {
  const result = await execFileAsync('/usr/bin/git', ['-c', 'core.hooksPath=/dev/null', ...args], {cwd: path, env: GIT_ENV, encoding: 'utf8', maxBuffer: 1024 * 1024});
  return result.stdout.trim();
}

function identity(composerPackage, craftHandle) { return deriveCraftPluginTargetId({composerPackage, craftHandle}); }
function expectation(checkpointDigest, targetId) {
  return {format: 'proof-carrying-workflows.suite-expectation-set', version: '2', expectationSetId: 'redirect-manager-ci-full-required', checkpointDigest, expectations: [{targetId, workflowId: 'quality-gate', claimId: 'composer-ci-full'}]};
}

export async function runComposerCiFullTopologyPilot(environment = process.env) {
  let retained = null;
  const gate = await runComposerCiFullPilot(environment, {retainValidated(value) { retained = structuredClone(value); }});
  if (gate.status !== 'completed' || retained === null) return gate;
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-ci-full-topology.')));
  try {
    const storePath = join(root, 'store'); const baseClone = join(root, 'base-next');
    const pluginTargetId = identity('lindemannrock/craft-redirect-manager', 'redirect-manager');
    const baseTargetId = identity('lindemannrock/craft-plugin-base', 'lindemannrock-base');
    const loggingTargetId = identity('lindemannrock/craft-logging-library', 'logging-library');
    await initializeSuiteStore({storePath, storeId: 'lindemannrock-craft-plugin-suite-topology-pilot', targetPaths: [environment.PCW_PLUGIN_REPOSITORY, environment.PCW_BASE_REPOSITORY, environment.PCW_LOGGING_REPOSITORY]});
    const [pluginTransition, baseTransition, loggingTransition] = await Promise.all([
      observeCommittedTransition({targetId: pluginTargetId, repositoryPath: environment.PCW_PLUGIN_REPOSITORY, baselineRevision: environment.PCW_PLUGIN_REVISION, resultRevision: environment.PCW_PLUGIN_REVISION}),
      observeCommittedTransition({targetId: baseTargetId, repositoryPath: environment.PCW_BASE_REPOSITORY, baselineRevision: environment.PCW_BASE_REVISION, resultRevision: environment.PCW_BASE_REVISION}),
      observeCommittedTransition({targetId: loggingTargetId, repositoryPath: environment.PCW_LOGGING_REPOSITORY, baselineRevision: environment.PCW_LOGGING_REVISION, resultRevision: environment.PCW_LOGGING_REVISION}),
    ]);
    for (const transition of [baseTransition, loggingTransition, pluginTransition].sort((a, b) => a.targetId.localeCompare(b.targetId))) await registerSuiteTransition({storePath, transition});
    const bundle = buildCraftQualityGateClaimBundle({
      runtime: retained.runtime,
      target: {composerPackage: 'lindemannrock/craft-redirect-manager', craftHandle: 'redirect-manager', snapshot: pluginTransition.capture.repositoryState.resultSnapshot},
      sharedTargets: [
        {inputId: 'base', target: {composerPackage: 'lindemannrock/craft-plugin-base', craftHandle: 'lindemannrock-base', snapshot: baseTransition.capture.repositoryState.resultSnapshot}},
        {inputId: 'logging', target: {composerPackage: 'lindemannrock/craft-logging-library', craftHandle: 'logging-library', snapshot: loggingTransition.capture.repositoryState.resultSnapshot}},
      ],
      inputEvidence: [...retained.inputs].sort((a, b) => a.id.localeCompare(b.id)), previousClaimDigest: null,
    });
    await registerSuiteClaim({storePath, claim: bundle.claim});
    const currentState = await inspectSuiteStore({storePath}); const currentCheckpoint = buildSuiteCheckpoint(currentState);
    const current = evaluateExpectationSet(expectation(currentCheckpoint.digest, pluginTargetId), currentState);
    if (current.results[0]?.status !== 'current') throw new Error('topology-current-failed');

    await cloneExact(environment.PCW_BASE_REPOSITORY, environment.PCW_BASE_REVISION, baseClone);
    await mkdir(join(baseClone, 'src', 'pcw-topology'), {recursive: true});
    await writeFile(join(baseClone, 'src', 'pcw-topology', 'probe.php'), "<?php\n// Disposable PCW topology probe.\n");
    await git(baseClone, ['add', '--', 'src/pcw-topology/probe.php']);
    await git(baseClone, ['commit', '--quiet', '-m', 'test: disposable topology transition']);
    const baseNext = await git(baseClone, ['rev-parse', 'HEAD']);
    const invalidatingTransition = await observeCommittedTransition({targetId: baseTargetId, repositoryPath: baseClone, baselineRevision: environment.PCW_BASE_REVISION, resultRevision: baseNext});
    await registerSuiteTransition({storePath, transition: invalidatingTransition});
    await rm(baseClone, {recursive: true});
    const invalidatedState = await inspectSuiteStore({storePath}); const invalidatedCheckpoint = buildSuiteCheckpoint(invalidatedState);
    const invalidated = evaluateExpectationSet(expectation(invalidatedCheckpoint.digest, pluginTargetId), invalidatedState);
    if (invalidated.results[0]?.status !== 'invalidated' || invalidated.results[0].invalidations[0]?.relationship !== 'cross-target') throw new Error('topology-invalidation-failed');
    return Object.freeze({version: '1', status: 'completed', proof: 'real-gate-claim-plus-disposable-fanout', gate, claim: {targetId: pluginTargetId, workflowId: 'quality-gate', claimId: 'composer-ci-full', claimDigest: bundle.claimDigest, vendorCurrentness: 'as-recorded'}, current: {checkpointDigest: currentCheckpoint.digest, status: current.results[0].status}, invalidated: {checkpointDigest: invalidatedCheckpoint.digest, status: invalidated.results[0].status, relationship: invalidated.results[0].invalidations[0].relationship, changedTargetId: baseTargetId}, offline: {baseCloneRemovedBeforeFinalEvaluation: true}, meaning: bundle.meaning, cleanupConfirmed: true});
  } catch {
    return Object.freeze({version: '1', status: 'blocked', code: 'composer-ci-full-topology.failed'});
  } finally { await rm(root, {recursive: true, force: true}); }
}
