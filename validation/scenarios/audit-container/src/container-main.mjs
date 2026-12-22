#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */
import {chmod, mkdir, rm} from 'node:fs/promises';
import path from 'node:path';

import {runGitEvidence} from '@proof-carrying-workflows/evidence';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {readAndVerifyAuthorityBoundary} from './authority-boundary.mjs';
import {FORMAT, SCENARIOS, VERSION} from './constants.mjs';
import {fileDigest, portableFileDigest, readJson, run, writeJson} from './container-support.mjs';
import {createFixture} from './fixture.mjs';

let activeStage = 'startup';

function requireScenarioResult(result, offline) {
  if (
    result.evidenceRun.artifactValid !== true ||
    result.evaluationArtifact.valid !== true ||
    offline.evidenceArtifactValid !== true ||
    offline.evaluationArtifactValid !== true ||
    result.evidenceRun.artifactDigest !== offline.evidenceArtifactDigest ||
    result.evaluationArtifact.digest !== offline.evaluationArtifactDigest ||
    result.findingClosed !== false ||
    result.pairing.authorizationIdMatch !== true ||
    result.pairing.evaluationInputRecordsMatch !== true ||
    result.pairing.orchestratorVerified !== true ||
    result.pairing.cryptographicallyLinked !== false ||
    offline.evidenceRecordsMatch !== true ||
    offline.orchestratorPairingVerified !== true ||
    offline.cryptographicallyLinked !== false ||
    result.evidenceRun.check[0]?.cleanupConfirmed !== true
  ) throw new Error('scenario invariant failed');

  if (result.scenario === 'authorized-fix') {
    if (
      result.decision !== 'accept' ||
      result.eligibleForMainAuditRevalidation !== true ||
      result.evidenceRun.check[0]?.classification !== 'pass' ||
      result.evidenceStatuses[0]?.status !== 'passing' ||
      result.claimStatuses[0]?.status !== 'invalidated' ||
      result.pairing.resultSnapshotMatch !== true ||
      offline.resultSnapshotMatch !== true ||
      result.violationCodes.length !== 0
    ) throw new Error('authorized scenario failed');
  } else if (result.scenario === 'out-of-scope-change') {
    if (
      result.decision !== 'reject' ||
      result.eligibleForMainAuditRevalidation !== false ||
      result.evidenceRun.check[0]?.classification !== 'pass' ||
      !result.violationCodes.includes('change.path-outside-authorization') ||
      !result.changes.some(({path: changedPath}) => changedPath === 'protected/owner.txt')
    ) throw new Error('scope scenario failed');
  } else if (result.scenario === 'stale-evidence') {
    if (
      result.decision !== 'reject' ||
      result.eligibleForMainAuditRevalidation !== false ||
      result.evidenceRun.check[0]?.classification !== 'pass' ||
      result.evidenceStatuses[0]?.status !== 'stale' ||
      result.pairing.resultSnapshotMatch !== false ||
      offline.resultSnapshotMatch !== false ||
      !result.violationCodes.includes('evidence.stale')
    ) throw new Error('stale scenario failed');
  } else if (result.scenario === 'failed-evidence') {
    if (
      result.decision !== 'reject' ||
      result.eligibleForMainAuditRevalidation !== false ||
      result.evidenceRun.check[0]?.classification !== 'fail' ||
      result.evidenceStatuses[0]?.status !== 'failed' ||
      !result.violationCodes.includes('evidence.failed')
    ) throw new Error('failure scenario failed');
  }
}

async function executePhase(script, args) {
  const result = await run(process.execPath, [script, ...args]);
  if (result.stderr.length !== 0) throw new Error('phase stderr');
}

async function runScenario(scenario) {
  activeStage = `${scenario}:fixture`;
  const scenarioRoot = path.join('/workspace', scenario);
  await mkdir(scenarioRoot, {recursive: true});
  const {authorityPath, repositoryPath} = await createFixture(scenarioRoot);
  const expectedAuthorityDigest = await fileDigest(authorityPath);
  const handoffPath = path.join(scenarioRoot, 'fix-handoff.json');
  const evidenceArtifactPath = path.join(scenarioRoot, 'evidence-run-artifact.json');
  const evaluationArtifactPath = path.join(scenarioRoot, 'evaluation-artifact.json');
  const expectationPath = path.join(scenarioRoot, 'offline-expectation.json');
  const validationPath = path.join(scenarioRoot, 'validation-result.json');
  const offlinePath = path.join(scenarioRoot, 'offline-verification.json');
  const sourceRoot = '/opt/workflows/validation/scenarios/audit-container/src';

  activeStage = `${scenario}:implementation`;
  await executePhase(path.join(sourceRoot, 'implementation-phase.mjs'), [
    scenario,
    repositoryPath,
    authorityPath,
    handoffPath,
  ]);
  await readAndVerifyAuthorityBoundary({
    authorityPath,
    expectedAuthorityDigest,
    handoffPath,
  });
  activeStage = `${scenario}:validation`;
  await executePhase(path.join(sourceRoot, 'validation-phase.mjs'), [
    scenario,
    repositoryPath,
    authorityPath,
    expectedAuthorityDigest,
    handoffPath,
    evidenceArtifactPath,
    evaluationArtifactPath,
    expectationPath,
    validationPath,
  ]);

  activeStage = `${scenario}:repository-removal`;
  const validation = await readJson(validationPath);
  await rm(repositoryPath, {recursive: true});
  activeStage = `${scenario}:offline-verification`;
  await executePhase(path.join(sourceRoot, 'offline-verify-phase.mjs'), [
    evidenceArtifactPath,
    evaluationArtifactPath,
    expectationPath,
    offlinePath,
  ]);
  const offline = await readJson(offlinePath);
  activeStage = `${scenario}:invariants`;
  requireScenarioResult(validation, offline);

  return {
    ...validation,
    offlineVerification: offline,
    repositoriesUnavailableDuringOfflineVerification: true,
  };
}

async function observeRunnerFailureBoundary() {
  activeStage = 'runner-infrastructure-failure:fixture';
  const scenarioRoot = '/workspace/runner-infrastructure-failure';
  await mkdir(scenarioRoot, {recursive: true});
  const {authorityPath, repositoryPath} = await createFixture(scenarioRoot);
  const authority = await readJson(authorityPath);
  const badExecutable =
    '/opt/workflows/validation/scenarios/audit-container/fixtures/bad-interpreter-check';
  const plan = structuredClone(authority.evidencePlan);
  plan.id = 'plan:audit-fix:runner-infrastructure-failure';
  plan.checks[0].executable = {
    path: badExecutable,
    sha256: await portableFileDigest(badExecutable),
  };
  plan.checks[0].arguments = [];
  const planPath = path.join(scenarioRoot, 'infrastructure-failure-plan.json');
  await writeJson(planPath, plan);
  await chmod(planPath, 0o444);

  let errorCode = null;
  let artifactProduced = false;
  try {
    activeStage = 'runner-infrastructure-failure:execution';
    const artifact = await runGitEvidence({
      repositoryPath,
      baselineRevision: 'HEAD',
      plan: await readJson(planPath),
    });
    artifactProduced = artifact !== undefined;
  } catch (error) {
    errorCode = error?.code ?? null;
  }
  await rm(scenarioRoot, {recursive: true});
  activeStage = 'runner-infrastructure-failure:invariants';
  if (artifactProduced || errorCode !== 'evidence.check-launch-failed') {
    activeStage = artifactProduced
      ? 'runner-infrastructure-failure:artifact-produced'
      : `runner-infrastructure-failure:error-${String(errorCode).replaceAll('.', '-')}`;
    throw new Error('runner failure observation failed');
  }
  return {
    checkFailureRecordProduced: false,
    evidenceArtifactProduced: false,
    ordinaryCheckFailure: false,
    planReachedExecution: true,
    runnerErrorCode: errorCode,
  };
}

async function main() {
  activeStage = 'container-setup';
  await mkdir('/tmp/home', {recursive: true});
  const scenarios = [];
  for (const scenario of SCENARIOS) scenarios.push(await runScenario(scenario));
  const runnerFailureObservation = await observeRunnerFailureBoundary();
  const summary = {
    version: VERSION,
    format: FORMAT,
    artifactPairing: {
      authenticated: false,
      cryptographicallyLinked: false,
      method: 'orchestrator-verified-record-and-snapshot-correspondence',
    },
    evidenceRunner: {
      externallyAuthorizedPlan: true,
      hashPinnedExecutable: true,
      processGroupCleanup: 'required-and-confirmed-per-successful-check',
      runnerArtifactsVerified: true,
    },
    findingAuthority: {
      implementationCanCloseFinding: false,
      kernelAcceptanceMeansClosure: false,
      mainAuditRevalidationRequired: true,
    },
    isolation: {
      capabilitiesDropped: 'ALL',
      containerUser: '65534:65534',
      cpuLimit: 1,
      memoryLimit: '256m',
      network: 'none',
      noNewPrivileges: true,
      outerContainerResourceContainment: true,
      pidsLimit: 64,
      platform: 'linux/amd64',
      repositoryStorage: 'ephemeral-tmpfs',
      rootFilesystem: 'read-only',
      workflowsMount: 'read-only',
    },
    runnerFailureObservation,
    scenarios,
  };
  process.stdout.write(stableStringify(summary));
}

main().catch(() => {
  process.stdout.write(stableStringify({
    code: 'audit-container-smoke.failed',
    message: 'The isolated audit smoke run failed.',
    stage: activeStage,
    version: '1',
  }));
  process.exitCode = 2;
});
