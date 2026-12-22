/** @copyright Copyright (c) 2026 LindemannRock */
import {verifyEvaluationArtifact} from '@proof-carrying-workflows/composition/verification';
import {
  evidenceRecordsFromArtifact,
  verifyEvidenceRunArtifact,
} from '@proof-carrying-workflows/evidence/verification';
import {canonicalize} from '@proof-carrying-workflows/kernel';
import {
  AUTHORITY_PREIMAGE_FORMAT,
  BUNDLE_FORMAT,
  BUNDLE_PREIMAGE_FORMAT,
  DIGEST_PATTERN,
  VERSION,
} from './constants.mjs';
import {
  computeLinkedAuthorityDigest,
  validateCanonicalAuthorization,
  validateEvidencePlanSummary,
} from './authority.mjs';
import {
  bundleDigest,
  evidenceRecordSetDigest,
} from './digests.mjs';
import {asLinkedProofError, LinkedProofError} from './errors.mjs';
import {canonicalEqual, requireExactRecord, requireValue} from './structure.mjs';

function validateExpectedAuthorityDigest(options, code) {
  requireExactRecord(options, ['expectedAuthorityDigest'], code);
  requireValue(DIGEST_PATTERN.test(options.expectedAuthorityDigest), code);
  return options.expectedAuthorityDigest;
}

function validateBundleStructure(bundle) {
  requireExactRecord(bundle, [
    'version',
    'format',
    'authority',
    'evidenceArtifact',
    'evaluationArtifact',
    'linkage',
    'integrity',
  ]);
  requireValue(bundle.version === VERSION && bundle.format === BUNDLE_FORMAT);
  requireExactRecord(bundle.authority, [
    'algorithm',
    'authorization',
    'digest',
    'evidencePlan',
    'preimageFormat',
  ]);
  requireValue(
    bundle.authority.algorithm === 'sha256' &&
      DIGEST_PATTERN.test(bundle.authority.digest) &&
      bundle.authority.preimageFormat === AUTHORITY_PREIMAGE_FORMAT,
  );
  validateEvidencePlanSummary(bundle.authority.evidencePlan, 'linked-proof.bundle-invalid');
  requireExactRecord(bundle.linkage, [
    'authorityDigest',
    'evidenceArtifactDigest',
    'evaluationArtifactDigest',
    'evidencePlan',
    'repositoryState',
    'evidenceRecordSetDigest',
    'evaluationDecision',
  ]);
  requireExactRecord(bundle.linkage.evidencePlan, ['id', 'fullPlanDigest']);
  requireExactRecord(bundle.linkage.repositoryState, [
    'version',
    'baselineSnapshot',
    'resultSnapshot',
  ]);
  requireValue(
    DIGEST_PATTERN.test(bundle.linkage.authorityDigest) &&
      DIGEST_PATTERN.test(bundle.linkage.evidenceArtifactDigest) &&
      DIGEST_PATTERN.test(bundle.linkage.evaluationArtifactDigest) &&
      DIGEST_PATTERN.test(bundle.linkage.evidencePlan.fullPlanDigest) &&
      DIGEST_PATTERN.test(bundle.linkage.evidenceRecordSetDigest) &&
      (bundle.linkage.evaluationDecision === 'accept' ||
        bundle.linkage.evaluationDecision === 'reject'),
  );
  requireExactRecord(bundle.integrity, ['algorithm', 'digest', 'preimageFormat']);
  requireValue(
    bundle.integrity.algorithm === 'sha256' &&
      DIGEST_PATTERN.test(bundle.integrity.digest) &&
      bundle.integrity.preimageFormat === BUNDLE_PREIMAGE_FORMAT,
  );
}

function verifyEmbeddedArtifacts(evidenceArtifact, evaluationArtifact) {
  try {
    return {
      evidence: verifyEvidenceRunArtifact(evidenceArtifact),
      evaluation: verifyEvaluationArtifact(evaluationArtifact),
      records: evidenceRecordsFromArtifact(evidenceArtifact),
    };
  } catch {
    throw new LinkedProofError('linked-proof.artifact-invalid');
  }
}

function expectedLinkage(bundle, authorityDigestValue, verified) {
  const evidenceState = bundle.evidenceArtifact.candidate.repositoryState;
  return canonicalize({
    authorityDigest: authorityDigestValue,
    evidenceArtifactDigest: verified.evidence.artifactDigest,
    evaluationArtifactDigest: verified.evaluation.artifactDigest,
    evidencePlan: {
      id: bundle.evidenceArtifact.plan.id,
      fullPlanDigest: bundle.evidenceArtifact.plan.fullPlanDigest,
    },
    repositoryState: evidenceState,
    evidenceRecordSetDigest: evidenceRecordSetDigest(verified.records),
    evaluationDecision: verified.evaluation.decision,
  });
}

function verifyLinkage(bundle, canonicalAuthority, anchoredEvidencePlan, verified) {
  const evidenceArtifact = bundle.evidenceArtifact;
  const evaluationArtifact = bundle.evaluationArtifact;
  const evidenceState = evidenceArtifact.candidate.repositoryState;
  const evaluationInput = evaluationArtifact.evaluationInput;
  const evaluationState = evaluationInput.repositoryState;
  const transition = evaluationArtifact.evaluation.transition;

  requireValue(
    canonicalEqual(canonicalAuthority, evaluationInput.authorization) &&
      evidenceArtifact.plan.authorizationId === canonicalAuthority.id &&
      evidenceArtifact.plan.id === anchoredEvidencePlan.id &&
      evidenceArtifact.plan.fullPlanDigest === anchoredEvidencePlan.fullPlanDigest &&
      canonicalAuthority.baselineSnapshot === evidenceArtifact.plan.baselineSnapshot &&
      canonicalAuthority.baselineSnapshot === evidenceState.baselineSnapshot &&
      canonicalAuthority.baselineSnapshot === evaluationState.baselineSnapshot &&
      canonicalAuthority.baselineSnapshot === evaluationInput.changeSet.baselineSnapshot &&
      canonicalAuthority.baselineSnapshot === transition.baselineSnapshot,
    'linked-proof.linkage-mismatch',
  );

  requireValue(
    canonicalEqual(evidenceState, evaluationState) &&
      evidenceState.resultSnapshot === evaluationInput.changeSet.resultSnapshot &&
      evidenceState.resultSnapshot === transition.resultSnapshot &&
      verified.records.every(
        (record) => record.resultSnapshot === evidenceState.resultSnapshot,
      ) &&
      canonicalEqual(verified.records, evaluationInput.changeSet.evidence),
    'linked-proof.linkage-mismatch',
  );
}

/** Verify a linked-proof bundle without repository, command, filesystem, or network access. */
export function verifyLinkedProofBundle(bundle, options) {
  try {
    const expectedAuthorityDigest = validateExpectedAuthorityDigest(
      options,
      'linked-proof.input-invalid',
    );
    validateBundleStructure(bundle);
    requireValue(
      bundleDigest(bundle) === bundle.integrity.digest,
      'linked-proof.integrity-mismatch',
    );

    const canonicalAuthority = validateCanonicalAuthorization(
      bundle.authority.authorization,
      'linked-proof.bundle-invalid',
    );
    const computedAuthorityDigest = computeLinkedAuthorityDigest({
      version: VERSION,
      authorization: canonicalAuthority,
      evidencePlan: bundle.authority.evidencePlan,
    });
    requireValue(
      computedAuthorityDigest === expectedAuthorityDigest &&
        bundle.authority.digest === expectedAuthorityDigest,
      'linked-proof.authority-anchor-mismatch',
    );

    const verified = verifyEmbeddedArtifacts(
      bundle.evidenceArtifact,
      bundle.evaluationArtifact,
    );
    verifyLinkage(bundle, canonicalAuthority, bundle.authority.evidencePlan, verified);
    requireValue(
      canonicalEqual(
        bundle.linkage,
        expectedLinkage(bundle, computedAuthorityDigest, verified),
      ),
      'linked-proof.linkage-mismatch',
    );

    return {
      bundleDigest: bundle.integrity.digest,
      decision: verified.evaluation.decision,
      expectedAuthorityDigest,
      valid: true,
      version: VERSION,
    };
  } catch (error) {
    throw asLinkedProofError(error);
  }
}

export {expectedLinkage, validateExpectedAuthorityDigest, verifyEmbeddedArtifacts, verifyLinkage};
