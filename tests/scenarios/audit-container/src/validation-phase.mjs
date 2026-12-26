#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */
import {writeFile} from 'node:fs/promises';
import path from 'node:path';

import {
  composeGitEvaluation,
  verifyEvaluationArtifact,
} from '@proof-carrying-workflows/composition';
import {
  evidenceRecordsFromArtifact,
  runGitEvidence,
  verifyEvidenceRunArtifact,
} from '@proof-carrying-workflows/evidence';
import {readAndVerifyAuthorityBoundary} from './authority-boundary.mjs';
import {readJson, sameValue, writeJson} from './container-support.mjs';
import {SCENARIOS} from './constants.mjs';

const [
  scenario,
  repositoryPath,
  authorityPath,
  expectedAuthorityDigest,
  handoffPath,
  evidenceArtifactPath,
  evaluationArtifactPath,
  expectationPath,
  resultPath,
] = process.argv.slice(2);

function evidenceStatus(artifact) {
  return artifact.evaluation.evidence.find(({id}) => id === 'behavioral-tests')?.status;
}

async function main() {
  if (!SCENARIOS.includes(scenario)) throw new Error('invalid scenario');
  const {authority, handoff} = await readAndVerifyAuthorityBoundary({
    authorityPath,
    expectedAuthorityDigest,
    handoffPath,
  });
  if (
    handoff.findingClosed !== false ||
    handoff.selfAccepted !== false ||
    authority.evidencePlan.authorizationId !== authority.authorization.id ||
    authority.evidencePlan.baselineSnapshot !== authority.authorization.baselineSnapshot
  ) {
    throw new Error('invalid authority or handoff');
  }

  const evidenceArtifact = await runGitEvidence({
    repositoryPath,
    baselineRevision: 'HEAD',
    plan: authority.evidencePlan,
  });
  const evidenceVerification = verifyEvidenceRunArtifact(evidenceArtifact);
  const extractedRecords = evidenceRecordsFromArtifact(evidenceArtifact);
  if (
    evidenceVerification.valid !== true ||
    evidenceVerification.authorizationId !== authority.authorization.id ||
    !sameValue(extractedRecords, evidenceArtifact.evidenceRecords)
  ) throw new Error('invalid evidence artifact');

  if (scenario === 'stale-evidence') {
    await writeFile(
      path.join(repositoryPath, 'src/math.mjs'),
      `export function add(left, right) {\n  return left + right + 2;\n}\n`,
    );
  }

  const evaluationArtifact = await composeGitEvaluation({
    version: '1',
    capture: {mode: 'working-tree', repositoryPath, baselineRevision: 'HEAD'},
    authorization: authority.authorization,
    evidence: {version: '1', records: extractedRecords},
    claims: authority.claims,
  });
  const evaluationVerification = verifyEvaluationArtifact(evaluationArtifact);
  const evaluationRecords = evaluationArtifact.evaluationInput.changeSet.evidence;
  if (!sameValue(evaluationRecords, extractedRecords)) {
    throw new Error('evaluation evidence pairing failed');
  }

  const lifecycle = await readJson(path.join(repositoryPath, '.audit/lifecycle.json'));
  const claim = evaluationArtifact.evaluation.claims.find(
    ({id}) => id === 'audit-area-core-reviewed',
  );
  const status = evidenceStatus(evaluationArtifact);
  const eligibleForMainAuditRevalidation =
    evaluationArtifact.evaluation.decision === 'accept' &&
    evidenceVerification.valid === true &&
    evaluationVerification.valid === true &&
    status === 'passing' &&
    claim?.status === 'invalidated' &&
    lifecycle.finding.findingClosed === false &&
    handoff.findingClosed === false &&
    handoff.selfAccepted === false;

  const runnerResultSnapshot = evidenceArtifact.candidate.repositoryState.resultSnapshot;
  const evaluationResultSnapshot = evaluationArtifact.evaluationInput.repositoryState.resultSnapshot;
  await writeJson(evidenceArtifactPath, evidenceArtifact);
  await writeJson(evaluationArtifactPath, evaluationArtifact);
  await writeJson(expectationPath, {
    evidenceArtifactDigest: evidenceVerification.artifactDigest,
    evaluationArtifactDigest: evaluationVerification.artifactDigest,
  });
  await writeJson(resultPath, {
    changes: evaluationArtifact.evaluation.changes,
    claimStatuses: evaluationArtifact.evaluation.claims.map(({id, status: claimStatus}) => ({
      id,
      status: claimStatus,
    })),
    decision: evaluationArtifact.evaluation.decision,
    eligibleForMainAuditRevalidation,
    evaluationArtifact: {
      digest: evaluationVerification.artifactDigest,
      valid: evaluationVerification.valid,
    },
    evidenceRun: {
      artifactDigest: evidenceVerification.artifactDigest,
      artifactValid: evidenceVerification.valid,
      authorizationId: evidenceVerification.authorizationId,
      candidateResultSnapshot: runnerResultSnapshot,
      check: evidenceArtifact.checks.map((check) => ({
        classification: check.classification,
        cleanupConfirmed: check.cleanupConfirmed,
        exitCode: check.exitCode,
        id: check.id,
      })),
      checkIds: evidenceArtifact.plan.checkIds,
      extractedRecords,
      fullPlanDigest: evidenceArtifact.plan.fullPlanDigest,
      planId: evidenceVerification.planId,
    },
    evidenceStatuses: evaluationArtifact.evaluation.evidence.map(
      ({id, status: recordStatus}) => ({id, status: recordStatus}),
    ),
    findingClosed: false,
    pairing: {
      authorizationIdMatch: evidenceVerification.authorizationId === authority.authorization.id,
      cryptographicallyLinked: false,
      evaluationInputRecordsMatch: sameValue(evaluationRecords, extractedRecords),
      evaluationResultSnapshot,
      orchestratorVerified: true,
      runnerResultSnapshot,
      resultSnapshotMatch: runnerResultSnapshot === evaluationResultSnapshot,
    },
    scenario,
    violationCodes: evaluationArtifact.evaluation.violations.map(({code}) => code),
    violations: evaluationArtifact.evaluation.violations,
  });
}

main().catch(() => {
  process.exitCode = 2;
});
