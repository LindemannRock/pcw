/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';

import {
  ContractValidationError,
  evaluate,
  stableStringify,
  validateEvaluationInput,
} from '@proof-carrying-workflows/kernel';

import {artifactDigest, artifactPreimage} from './artifact.mjs';
import {
  ARTIFACT_FORMAT,
  ARTIFACT_PREIMAGE_FORMAT,
  VERSION,
  WORKTREE_INCLUSION_POLICY,
  WORKTREE_RESULT_FORMAT,
} from './constants.mjs';
import {CompositionError, asCompositionError} from './errors.mjs';
import {normalizeEvaluationInput} from './normalize.mjs';
import {canonicalEqual, compareChanges, requireExactRecord} from './structure.mjs';

const OID_LENGTHS = Object.freeze({sha1: 40, sha256: 64});

function requireValue(condition, code = 'composition.artifact-invalid') {
  if (!condition) throw new CompositionError(code);
}

function isOid(value, objectFormat) {
  const length = OID_LENGTHS[objectFormat];
  return (
    length !== undefined &&
    typeof value === 'string' &&
    value.length === length &&
    /^[0-9a-f]+$/u.test(value)
  );
}

function isDigest(value) {
  return typeof value === 'string' && /^sha256:[0-9a-f]{64}$/u.test(value);
}

function treeSnapshot(objectFormat, treeObjectId) {
  return `git-tree:${objectFormat}:${treeObjectId}`;
}

function validateEndpoint(endpoint, objectFormat) {
  requireExactRecord(endpoint, ['commitObjectId', 'treeObjectId']);
  requireValue(isOid(endpoint.commitObjectId, objectFormat));
  requireValue(isOid(endpoint.treeObjectId, objectFormat));
}

function requireSortedChanges(changes) {
  requireValue(Array.isArray(changes));
  requireValue(
    changes.every((entry, index) => index === 0 || compareChanges(changes[index - 1], entry) < 0),
    'composition.capture-mismatch',
  );
}

function validateCaptureBase(capture) {
  requireExactRecord(capture, [
    'version',
    'provider',
    'captureMode',
    'repositoryState',
    'changeSet',
    'provenance',
  ]);
  requireValue(capture.version === VERSION && capture.provider === 'git');
  requireValue(['committed-revisions', 'working-tree'].includes(capture.captureMode));
  requireExactRecord(capture.repositoryState, ['version', 'baselineSnapshot', 'resultSnapshot']);
  requireValue(capture.repositoryState.version === VERSION);
  requireExactRecord(capture.changeSet, [
    'version',
    'baselineSnapshot',
    'resultSnapshot',
    'changes',
    'evidence',
  ]);
  requireValue(capture.changeSet.version === VERSION);
  requireValue(Array.isArray(capture.changeSet.evidence) && capture.changeSet.evidence.length === 0,
    'composition.capture-mismatch');
  requireSortedChanges(capture.changeSet.changes);
  requireValue(
    capture.changeSet.baselineSnapshot === capture.repositoryState.baselineSnapshot &&
      capture.changeSet.resultSnapshot === capture.repositoryState.resultSnapshot,
    'composition.capture-mismatch',
  );
  requireValue(
    capture.repositoryState.baselineSnapshot === capture.repositoryState.resultSnapshot
      ? capture.changeSet.changes.length === 0
      : capture.changeSet.changes.length > 0,
    'composition.capture-mismatch',
  );
}

function validateCommittedCapture(capture) {
  requireExactRecord(capture.provenance, [
    'version',
    'provider',
    'objectFormat',
    'baseline',
    'result',
  ]);
  const provenance = capture.provenance;
  requireValue(provenance.version === VERSION && provenance.provider === 'git');
  requireValue(Object.hasOwn(OID_LENGTHS, provenance.objectFormat));
  validateEndpoint(provenance.baseline, provenance.objectFormat);
  validateEndpoint(provenance.result, provenance.objectFormat);
  requireValue(
    capture.repositoryState.baselineSnapshot ===
      treeSnapshot(provenance.objectFormat, provenance.baseline.treeObjectId) &&
      capture.repositoryState.resultSnapshot ===
        treeSnapshot(provenance.objectFormat, provenance.result.treeObjectId),
    'composition.capture-mismatch',
  );
}

function validateDetailedEntries(entries) {
  requireValue(Array.isArray(entries));
  for (const entry of entries) {
    if (entry?.action === 'delete') {
      requireExactRecord(entry, ['action', 'path']);
    } else {
      requireExactRecord(entry, ['action', 'path', 'mode', 'contentDigest']);
      requireValue(entry.action === 'add' || entry.action === 'modify');
      requireValue(entry.mode === '100644' || entry.mode === '100755');
      requireValue(isDigest(entry.contentDigest));
    }
  }
  requireSortedChanges(entries);
}

function worktreeSnapshot(baselineSnapshot, entries) {
  if (entries.length === 0) return baselineSnapshot;
  const preimage = {
    format: WORKTREE_RESULT_FORMAT,
    version: VERSION,
    baselineSnapshot,
    inclusionPolicy: WORKTREE_INCLUSION_POLICY,
    entries,
  };
  return `git-worktree:sha256:${createHash('sha256')
    .update(stableStringify(preimage), 'utf8')
    .digest('hex')}`;
}

function validateWorktreeCapture(capture) {
  requireExactRecord(capture.provenance, [
    'version',
    'provider',
    'objectFormat',
    'baseline',
    'result',
  ]);
  const provenance = capture.provenance;
  requireValue(provenance.version === VERSION && provenance.provider === 'git');
  requireValue(Object.hasOwn(OID_LENGTHS, provenance.objectFormat));
  validateEndpoint(provenance.baseline, provenance.objectFormat);
  requireExactRecord(provenance.result, ['format', 'inclusionPolicy', 'detailedEntries']);
  requireValue(
    provenance.result.format === WORKTREE_RESULT_FORMAT &&
      provenance.result.inclusionPolicy === WORKTREE_INCLUSION_POLICY,
  );
  validateDetailedEntries(provenance.result.detailedEntries);

  const baselineSnapshot = treeSnapshot(provenance.objectFormat, provenance.baseline.treeObjectId);
  requireValue(capture.repositoryState.baselineSnapshot === baselineSnapshot,
    'composition.capture-mismatch');
  const publicChanges = provenance.result.detailedEntries.map(({action, path}) => ({action, path}));
  requireValue(canonicalEqual(capture.changeSet.changes, publicChanges),
    'composition.capture-mismatch');
  requireValue(
    capture.repositoryState.resultSnapshot ===
      worktreeSnapshot(baselineSnapshot, provenance.result.detailedEntries),
    'composition.capture-mismatch',
  );
}

function validateCapture(capture) {
  validateCaptureBase(capture);
  if (capture.captureMode === 'committed-revisions') validateCommittedCapture(capture);
  else validateWorktreeCapture(capture);
}

function validateArtifactStructure(artifact) {
  requireExactRecord(artifact, [
    'version',
    'format',
    'capture',
    'evaluationInput',
    'evaluation',
    'integrity',
  ]);
  requireValue(artifact.version === VERSION && artifact.format === ARTIFACT_FORMAT);
  requireExactRecord(artifact.integrity, ['algorithm', 'digest', 'preimageFormat']);
  requireValue(
    artifact.integrity.algorithm === 'sha256' &&
      isDigest(artifact.integrity.digest) &&
      artifact.integrity.preimageFormat === ARTIFACT_PREIMAGE_FORMAT,
  );
}

/**
 * Verify a portable artifact without repository, command, network, or filesystem access.
 */
export function verifyEvaluationArtifact(artifact) {
  try {
    validateArtifactStructure(artifact);
    const preimage = artifactPreimage(artifact);
    requireValue(
      artifactDigest(preimage) === artifact.integrity.digest,
      'composition.integrity-mismatch',
    );

    try {
      validateEvaluationInput(artifact.evaluationInput);
    } catch (error) {
      if (error instanceof ContractValidationError) {
        throw new CompositionError('composition.artifact-invalid');
      }
      throw error;
    }
    validateCapture(artifact.capture);

    requireValue(
      canonicalEqual(artifact.capture.repositoryState, artifact.evaluationInput.repositoryState),
      'composition.capture-mismatch',
    );
    requireValue(
      canonicalEqual(artifact.capture.changeSet, {
        ...artifact.evaluationInput.changeSet,
        evidence: [],
      }),
      'composition.capture-mismatch',
    );

    requireValue(
      canonicalEqual(
        artifact.evaluationInput,
        normalizeEvaluationInput(
          artifact.capture,
          artifact.evaluationInput.authorization,
          artifact.evaluationInput.changeSet.evidence,
          artifact.evaluationInput.claims,
        ),
      ),
      'composition.artifact-invalid',
    );

    const evaluation = evaluate(artifact.evaluationInput);
    requireValue(canonicalEqual(evaluation, artifact.evaluation), 'composition.evaluation-mismatch');

    return {
      artifactDigest: artifact.integrity.digest,
      decision: evaluation.decision,
      valid: true,
      version: VERSION,
    };
  } catch (error) {
    throw asCompositionError(error);
  }
}
