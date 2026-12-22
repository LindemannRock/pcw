/** @copyright Copyright (c) 2026 LindemannRock */
import {captureGitWorktreeTransition} from '@proof-carrying-workflows/git-adapter';
import {stableStringify} from '@proof-carrying-workflows/kernel';

import {buildEvidenceArtifact} from './artifact.mjs';
import {asEvidenceRunnerError, EvidenceRunnerError} from './errors.mjs';
import {executeCheck} from './execution.mjs';
import {
  resolveRepositoryRoot,
  resolveWorkingDirectory,
  verifyExecutable,
} from './filesystem.mjs';
import {digestValue, validateAndNormalizePlan} from './plan.mjs';
import {requireExactRecord} from './structure.mjs';
import {verifyEvidenceRunArtifact} from './verify.mjs';

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u;
const POSIX_PLATFORMS = new Set(['darwin', 'linux']);

function validateRequest(request) {
  requireExactRecord(
    request,
    ['repositoryPath', 'baselineRevision', 'plan'],
    'evidence.input-invalid',
  );
  if (
    typeof request.repositoryPath !== 'string' ||
    request.repositoryPath.length === 0 ||
    CONTROL_CHARACTERS.test(request.repositoryPath) ||
    typeof request.baselineRevision !== 'string' ||
    request.baselineRevision.length === 0 ||
    request.baselineRevision.length > 1024 ||
    CONTROL_CHARACTERS.test(request.baselineRevision)
  ) throw new EvidenceRunnerError('evidence.input-invalid');
}

async function capture(repositoryPath, baselineRevision) {
  try {
    return await captureGitWorktreeTransition({repositoryPath, baselineRevision});
  } catch {
    throw new EvidenceRunnerError('evidence.capture-failed');
  }
}

function sameCandidateState(candidate, observed) {
  return (
    stableStringify(candidate.repositoryState) === stableStringify(observed.repositoryState) &&
    stableStringify(candidate.changeSet.changes) === stableStringify(observed.changeSet.changes)
  );
}

async function requireStableCapture(candidate, repositoryPath, baselineRevision) {
  const observed = await capture(repositoryPath, baselineRevision);
  if (!sameCandidateState(candidate, observed)) {
    throw new EvidenceRunnerError('evidence.repository-changed');
  }
  return observed;
}

/**
 * Run an ordered, hash-pinned evidence plan against a stable Git working-tree candidate.
 */
export async function runGitEvidence(request) {
  try {
    validateRequest(request);
    const plan = validateAndNormalizePlan(request.plan);
    if (!POSIX_PLATFORMS.has(process.platform)) {
      throw new EvidenceRunnerError('evidence.platform-unsupported');
    }
    const repositoryPath = await resolveRepositoryRoot(request.repositoryPath);
    const candidate = await capture(repositoryPath, request.baselineRevision);
    if (candidate.repositoryState.baselineSnapshot !== plan.baselineSnapshot) {
      throw new EvidenceRunnerError('evidence.baseline-mismatch');
    }

    const checkResults = [];
    for (const check of plan.checks) {
      const workingDirectory = await resolveWorkingDirectory(
        repositoryPath,
        check.workingDirectory,
      );
      const before = await requireStableCapture(candidate, repositoryPath, request.baselineRevision);
      const executableDigest = await verifyExecutable(check.executable);

      let executionResult;
      let executionError;
      try {
        executionResult = await executeCheck(check, workingDirectory);
      } catch (error) {
        executionError = asEvidenceRunnerError(error, 'evidence.run-failed');
      }

      let after;
      let afterCaptureError;
      try {
        after = await requireStableCapture(candidate, repositoryPath, request.baselineRevision);
      } catch (error) {
        afterCaptureError = asEvidenceRunnerError(error, 'evidence.capture-failed');
      }

      let afterExecutableError;
      try {
        await verifyExecutable(check.executable);
      } catch (error) {
        afterExecutableError = asEvidenceRunnerError(error, 'evidence.executable-invalid');
      }

      if (afterCaptureError !== undefined) throw afterCaptureError;
      if (afterExecutableError !== undefined) throw afterExecutableError;
      if (executionError !== undefined) throw executionError;

      checkResults.push({
        id: check.id,
        checkDigest: digestValue(check),
        classification: executionResult.classification,
        exitCode: executionResult.exitCode,
        stdout: executionResult.stdout,
        stderr: executionResult.stderr,
        beforeResultSnapshot: before.repositoryState.resultSnapshot,
        afterResultSnapshot: after.repositoryState.resultSnapshot,
        executableDigest,
        cleanupConfirmed: executionResult.cleanupConfirmed,
      });
    }

    const artifact = buildEvidenceArtifact(plan, candidate, checkResults);
    verifyEvidenceRunArtifact(artifact);
    return artifact;
  } catch (error) {
    throw asEvidenceRunnerError(error, 'evidence.run-failed');
  }
}
