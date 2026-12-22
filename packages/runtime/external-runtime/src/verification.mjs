/** @copyright Copyright (c) 2026 LindemannRock */
import {
  verifyExternalRuntimeAttestation,
} from '@proof-carrying-workflows/authenticated-provenance/runtime-v2';
import {
  evidenceRecordsFromArtifact,
  verifyEvidenceRunArtifact,
} from '@proof-carrying-workflows/evidence/verification';
import {evidenceRecordSetDigest} from '@proof-carrying-workflows/linked-proof';
import {canonicalize} from '@proof-carrying-workflows/kernel';

import {
  externalRuntimeSubject,
  validateEnvelopeIntegrity,
  validateExternalRuntimeAuthority,
  validateExternalRuntimeObservation,
  validatePlanAgainstAuthority,
} from './contracts.mjs';
import {asExternalRuntimeError} from './errors.mjs';
import {canonicalEqual, requireExactRecord, requireValue} from './structure.mjs';

function validateOptions(options) {
  requireExactRecord(options, [
    'authority', 'expectedAuthorityDigest', 'expectedPlanDigest',
    'runtimeTrustPolicy', 'expectedRuntimeTrustPolicyDigest', 'plan',
  ], 'external-runtime.input-invalid');
  const anchors = {
    expectedAuthorityDigest: options.expectedAuthorityDigest,
    expectedPlanDigest: options.expectedPlanDigest,
    expectedRuntimeTrustPolicyDigest: options.expectedRuntimeTrustPolicyDigest,
  };
  const authority = options.plan === null
    ? validateExternalRuntimeAuthority(options.authority, anchors)
    : validatePlanAgainstAuthority(options.plan, options.authority, anchors).authority;
  return {anchors, authority};
}

function validateV1Correspondence(artifact, observation, authority) {
  requireValue(
    artifact.candidate.repositoryState.baselineSnapshot === authority.candidate.baselineSnapshot &&
    artifact.candidate.repositoryState.resultSnapshot === authority.candidate.resultSnapshot,
    'external-runtime.candidate-mismatch',
  );
  requireValue(artifact.checks.length === observation.checks.length, 'external-runtime.result-mismatch');
  for (const [index, observed] of observation.checks.entries()) {
    const v1 = artifact.checks[index];
    requireValue(
      v1.id === observed.id &&
      v1.classification === observed.classification &&
      v1.exitCode === observed.exitCode &&
      canonicalEqual(v1.stdout, observed.stdout) &&
      canonicalEqual(v1.stderr, observed.stderr),
      'external-runtime.result-mismatch',
    );
  }
}

/**
 * Pure offline verification. Kernel records are returned only after every v1/v2,
 * cleanup, candidate, policy, and signature boundary has passed.
 */
export function verifyExternalRuntimeEvidenceEnvelope(envelope, options) {
  try {
    const {authority} = validateOptions(options);
    const normalizedEnvelope = validateEnvelopeIntegrity(envelope);
    verifyEvidenceRunArtifact(normalizedEnvelope.evidenceArtifact);
    const observation = validateExternalRuntimeObservation(normalizedEnvelope.observation, authority);
    validateV1Correspondence(normalizedEnvelope.evidenceArtifact, observation, authority);
    const records = evidenceRecordsFromArtifact(normalizedEnvelope.evidenceArtifact);
    const recordSetDigest = evidenceRecordSetDigest(records);
    const subject = externalRuntimeSubject({
      authority,
      observation,
      evidenceArtifactDigest: normalizedEnvelope.evidenceArtifact.integrity.digest,
      evidenceRecordSetDigest: recordSetDigest,
    });
    const attestation = verifyExternalRuntimeAttestation(normalizedEnvelope.attestation, {
      expectedSubject: subject,
      trustPolicy: options.runtimeTrustPolicy,
      expectedTrustPolicyDigest: options.expectedRuntimeTrustPolicyDigest,
    });
    return canonicalize({
      version: '2',
      valid: true,
      authorityDigest: options.expectedAuthorityDigest,
      planDigest: options.expectedPlanDigest,
      observationDigest: observation.integrity.digest,
      evidenceArtifactDigest: normalizedEnvelope.evidenceArtifact.integrity.digest,
      evidenceRecordSetDigest: recordSetDigest,
      runtimeTrustPolicyDigest: options.expectedRuntimeTrustPolicyDigest,
      keyId: attestation.keyId,
      evidenceRecords: records,
    });
  } catch (error) {
    throw asExternalRuntimeError(error, 'external-runtime.verification-failed');
  }
}
