/** @copyright Copyright (c) 2026 LindemannRock */
import {compareStrings} from '@proof-carrying-workflows/kernel';

import {
  ARTIFACT_FORMAT,
  ARTIFACT_PREIMAGE_FORMAT,
  DIGEST_PATTERN,
  ID_PATTERN,
  SNAPSHOT_PATTERN,
  VERSION,
} from './constants.mjs';
import {artifactDigest, artifactPreimage} from './artifact.mjs';
import {asEvidenceRunnerError, EvidenceRunnerError} from './errors.mjs';
import {canonicalEqual, requireExactRecord, requireValue} from './structure.mjs';

function validateRepositoryState(value) {
  requireExactRecord(value, ['version', 'baselineSnapshot', 'resultSnapshot']);
  requireValue(
    value.version === VERSION &&
    SNAPSHOT_PATTERN.test(value.baselineSnapshot) &&
    SNAPSHOT_PATTERN.test(value.resultSnapshot),
  );
}

function validatePlanSummary(plan, resultSnapshot) {
  requireExactRecord(plan, [
    'version',
    'id',
    'authorizationId',
    'baselineSnapshot',
    'checkIds',
    'fullPlanDigest',
  ]);
  requireValue(
    plan.version === VERSION &&
    ID_PATTERN.test(plan.id) &&
    ID_PATTERN.test(plan.authorizationId) &&
    SNAPSHOT_PATTERN.test(plan.baselineSnapshot) &&
    DIGEST_PATTERN.test(plan.fullPlanDigest) &&
    Array.isArray(plan.checkIds) &&
    plan.checkIds.length > 0,
  );
  const seen = new Set();
  for (const id of plan.checkIds) {
    requireValue(ID_PATTERN.test(id) && !seen.has(id));
    seen.add(id);
  }
  requireValue(typeof resultSnapshot === 'string');
}

function validateOutputSummary(summary) {
  requireExactRecord(summary, ['byteCount', 'digest']);
  requireValue(
    Number.isSafeInteger(summary.byteCount) &&
    summary.byteCount >= 0 &&
    DIGEST_PATTERN.test(summary.digest),
  );
}

function validateCheckResult(check, id, resultSnapshot) {
  requireExactRecord(check, [
    'id',
    'checkDigest',
    'classification',
    'exitCode',
    'stdout',
    'stderr',
    'beforeResultSnapshot',
    'afterResultSnapshot',
    'executableDigest',
    'cleanupConfirmed',
  ]);
  requireValue(
    check.id === id &&
    DIGEST_PATTERN.test(check.checkDigest) &&
    (check.classification === 'pass' || check.classification === 'fail') &&
    Number.isSafeInteger(check.exitCode) &&
    check.exitCode >= 0 &&
    check.exitCode <= 255 &&
    check.beforeResultSnapshot === resultSnapshot &&
    check.afterResultSnapshot === resultSnapshot &&
    DIGEST_PATTERN.test(check.executableDigest) &&
    check.cleanupConfirmed === true,
  );
  requireValue(
    (check.classification === 'pass' && check.exitCode === 0) ||
    (check.classification === 'fail' && check.exitCode !== 0),
  );
  validateOutputSummary(check.stdout);
  validateOutputSummary(check.stderr);
}

function validateEvidenceRecords(records, checks, resultSnapshot) {
  requireValue(Array.isArray(records) && records.length === checks.length);
  const expected = checks
    .map((check) => ({
      id: check.id,
      result: check.classification,
      resultSnapshot,
    }))
    .sort((left, right) => compareStrings(left.id, right.id));

  for (const record of records) {
    requireExactRecord(record, ['id', 'result', 'resultSnapshot']);
    requireValue(
      ID_PATTERN.test(record.id) &&
      (record.result === 'pass' || record.result === 'fail') &&
      record.resultSnapshot === resultSnapshot,
    );
  }
  requireValue(canonicalEqual(records, expected));
}

function validateArtifact(artifact) {
  requireExactRecord(artifact, [
    'version',
    'format',
    'plan',
    'candidate',
    'evidenceRecords',
    'checks',
    'integrity',
  ]);
  requireValue(artifact.version === VERSION && artifact.format === ARTIFACT_FORMAT);
  requireExactRecord(artifact.integrity, ['algorithm', 'digest', 'preimageFormat']);
  requireValue(
    artifact.integrity.algorithm === 'sha256' &&
    DIGEST_PATTERN.test(artifact.integrity.digest) &&
    artifact.integrity.preimageFormat === ARTIFACT_PREIMAGE_FORMAT,
  );

  const preimage = artifactPreimage(artifact);
  requireValue(
    artifactDigest(preimage) === artifact.integrity.digest,
    'evidence.integrity-mismatch',
  );

  requireExactRecord(artifact.candidate, ['repositoryState']);
  validateRepositoryState(artifact.candidate.repositoryState);
  const {baselineSnapshot, resultSnapshot} = artifact.candidate.repositoryState;
  validatePlanSummary(artifact.plan, resultSnapshot);
  requireValue(artifact.plan.baselineSnapshot === baselineSnapshot);
  requireValue(
    Array.isArray(artifact.checks) &&
    artifact.checks.length === artifact.plan.checkIds.length,
  );
  artifact.checks.forEach((check, index) => {
    validateCheckResult(check, artifact.plan.checkIds[index], resultSnapshot);
  });
  validateEvidenceRecords(artifact.evidenceRecords, artifact.checks, resultSnapshot);
}

/** Verify a portable evidence-run artifact without repository or command access. */
export function verifyEvidenceRunArtifact(artifact) {
  try {
    validateArtifact(artifact);
    return {
      artifactDigest: artifact.integrity.digest,
      authorizationId: artifact.plan.authorizationId,
      planId: artifact.plan.id,
      valid: true,
      version: VERSION,
    };
  } catch (error) {
    throw asEvidenceRunnerError(error);
  }
}

/** Verify first, then return a detached canonical kernel evidence-record array. */
export function evidenceRecordsFromArtifact(artifact) {
  verifyEvidenceRunArtifact(artifact);
  return artifact.evidenceRecords.map((record) => ({...record}));
}

export {EvidenceRunnerError};
