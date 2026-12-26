#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */
import {verifyEvaluationArtifact} from '@proof-carrying-workflows/composition';
import {
  evidenceRecordsFromArtifact,
  verifyEvidenceRunArtifact,
} from '@proof-carrying-workflows/evidence';
import {readJson, sameValue, writeJson} from './container-support.mjs';

const [evidenceArtifactPath, evaluationArtifactPath, expectationPath, resultPath] =
  process.argv.slice(2);

async function main() {
  const evidenceArtifact = await readJson(evidenceArtifactPath);
  const evaluationArtifact = await readJson(evaluationArtifactPath);
  const expectation = await readJson(expectationPath);
  const evidenceVerification = verifyEvidenceRunArtifact(evidenceArtifact);
  const evaluationVerification = verifyEvaluationArtifact(evaluationArtifact);
  const extractedRecords = evidenceRecordsFromArtifact(evidenceArtifact);
  const evaluationRecords = evaluationArtifact.evaluationInput.changeSet.evidence;
  if (
    evidenceVerification.valid !== true ||
    evaluationVerification.valid !== true ||
    evidenceVerification.artifactDigest !== expectation.evidenceArtifactDigest ||
    evaluationVerification.artifactDigest !== expectation.evaluationArtifactDigest ||
    !sameValue(extractedRecords, evaluationRecords)
  ) throw new Error('offline pairing failed');

  const runnerResultSnapshot = evidenceArtifact.candidate.repositoryState.resultSnapshot;
  const evaluationResultSnapshot = evaluationArtifact.evaluationInput.repositoryState.resultSnapshot;
  await writeJson(resultPath, {
    cryptographicallyLinked: false,
    evidenceArtifactDigest: evidenceVerification.artifactDigest,
    evidenceArtifactValid: evidenceVerification.valid,
    evidenceRecordsMatch: true,
    evaluationArtifactDigest: evaluationVerification.artifactDigest,
    evaluationArtifactValid: evaluationVerification.valid,
    evaluationResultSnapshot,
    orchestratorPairingVerified: true,
    resultSnapshotMatch: runnerResultSnapshot === evaluationResultSnapshot,
    runnerResultSnapshot,
    version: '1',
  });
}

main().catch(() => {
  process.exitCode = 2;
});
