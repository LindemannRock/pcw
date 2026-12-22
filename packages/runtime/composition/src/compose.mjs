/** @copyright Copyright (c) 2026 LindemannRock */
import {
  captureGitTransition,
  captureGitWorktreeTransition,
} from '@proof-carrying-workflows/git-adapter';
import {
  ContractValidationError,
  evaluate,
  validateEvaluationInput,
} from '@proof-carrying-workflows/kernel';

import {buildArtifact} from './artifact.mjs';
import {VERSION} from './constants.mjs';
import {CompositionError, asCompositionError} from './errors.mjs';
import {normalizeEvaluationInput} from './normalize.mjs';
import {requireExactRecord} from './structure.mjs';

function validateRequestShape(request) {
  requireExactRecord(
    request,
    ['version', 'capture', 'authorization', 'evidence', 'claims'],
    'composition.input-invalid',
  );
  if (request.version !== VERSION) throw new CompositionError('composition.input-invalid');

  if (request.capture === null || typeof request.capture !== 'object' || Array.isArray(request.capture)) {
    throw new CompositionError('composition.input-invalid');
  }
  if (request.capture.mode === 'committed-revisions') {
    requireExactRecord(
      request.capture,
      ['mode', 'repositoryPath', 'baselineRevision', 'resultRevision'],
      'composition.input-invalid',
    );
  } else if (request.capture.mode === 'working-tree') {
    requireExactRecord(
      request.capture,
      ['mode', 'repositoryPath', 'baselineRevision'],
      'composition.input-invalid',
    );
  } else {
    throw new CompositionError('composition.input-invalid');
  }

  requireExactRecord(request.evidence, ['version', 'records'], 'composition.input-invalid');
  if (request.evidence.version !== VERSION) throw new CompositionError('composition.input-invalid');

  // Structural kernel validation happens before repository access. The placeholder
  // endpoints affect no structural rule and are replaced by captured facts below.
  const placeholderSnapshot = 'composition:placeholder';
  validateEvaluationInput({
    repositoryState: {
      version: VERSION,
      baselineSnapshot: placeholderSnapshot,
      resultSnapshot: placeholderSnapshot,
    },
    authorization: request.authorization,
    changeSet: {
      version: VERSION,
      baselineSnapshot: placeholderSnapshot,
      resultSnapshot: placeholderSnapshot,
      changes: [],
      evidence: request.evidence.records,
    },
    claims: request.claims,
  });
}

async function captureRepository(capture) {
  if (capture.mode === 'working-tree') {
    return captureGitWorktreeTransition({
      repositoryPath: capture.repositoryPath,
      baselineRevision: capture.baselineRevision,
    });
  }
  return captureGitTransition({
    repositoryPath: capture.repositoryPath,
    baselineRevision: capture.baselineRevision,
    resultRevision: capture.resultRevision,
  });
}

/**
 * Capture a supported Git transition and compose a portable evaluation artifact.
 */
export async function composeGitEvaluation(request) {
  try {
    validateRequestShape(request);
  } catch (error) {
    if (error instanceof CompositionError) throw error;
    if (error instanceof ContractValidationError) {
      throw new CompositionError('composition.input-invalid');
    }
    throw asCompositionError(error, 'composition.input-invalid');
  }

  let capture;
  try {
    capture = await captureRepository(request.capture);
  } catch {
    throw new CompositionError('composition.capture-failed');
  }

  try {
    const evaluationInput = normalizeEvaluationInput(
      capture,
      request.authorization,
      request.evidence.records,
      request.claims,
    );
    validateEvaluationInput(evaluationInput);
    const evaluation = evaluate(evaluationInput);
    return buildArtifact({capture, evaluationInput, evaluation});
  } catch (error) {
    if (error instanceof CompositionError) throw error;
    throw new CompositionError('composition.input-invalid');
  }
}
