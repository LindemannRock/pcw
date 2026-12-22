/** @copyright Copyright (c) 2026 LindemannRock */
import {verify} from 'node:crypto';

import {canonicalize} from '@proof-carrying-workflows/kernel';
import {verifyLinkedProofBundle} from '@proof-carrying-workflows/linked-proof/verification';

import {
  ALGORITHM,
  ATTESTATION_FORMAT,
  BASE64URL_PATTERN,
  DIGEST_PATTERN,
  ID_PATTERN,
  ROLE,
  SIGNATURE_ENCODING,
  VERSION,
} from './constants.mjs';
import {
  asAuthenticatedProvenanceError,
  AuthenticatedProvenanceError,
} from './errors.mjs';
import {publicKeyFromRecord, validateKeyId} from './keys.mjs';
import {authorizedPolicyKey, validatePolicyAnchor} from './policy.mjs';
import {signaturePreimage} from './preimage.mjs';
import {canonicalEqual, requireExactRecord, requireValue} from './structure.mjs';
import {subjectFromEvidence} from './subject.mjs';

function validateSubject(subject) {
  requireExactRecord(subject, [
    'evidenceArtifactDigest',
    'linkedAuthorityDigest',
    'authorizationId',
    'evidencePlan',
    'repositoryState',
    'evidenceRecordSetDigest',
  ]);
  requireValue(
    DIGEST_PATTERN.test(subject.evidenceArtifactDigest) &&
      DIGEST_PATTERN.test(subject.linkedAuthorityDigest) &&
      ID_PATTERN.test(subject.authorizationId) &&
      DIGEST_PATTERN.test(subject.evidenceRecordSetDigest),
  );
  requireExactRecord(subject.evidencePlan, ['id', 'fullPlanDigest']);
  requireValue(
    ID_PATTERN.test(subject.evidencePlan.id) &&
      DIGEST_PATTERN.test(subject.evidencePlan.fullPlanDigest),
  );
  requireExactRecord(subject.repositoryState, [
    'version',
    'baselineSnapshot',
    'resultSnapshot',
  ]);
  requireValue(
    subject.repositoryState.version === VERSION &&
      typeof subject.repositoryState.baselineSnapshot === 'string' &&
      subject.repositoryState.baselineSnapshot.length > 0 &&
      typeof subject.repositoryState.resultSnapshot === 'string' &&
      subject.repositoryState.resultSnapshot.length > 0,
  );
}

function validateSigner(signer) {
  requireExactRecord(signer, ['keyId', 'role', 'algorithm', 'trustPolicy']);
  validateKeyId(signer.keyId, 'authenticated-provenance.attestation-invalid');
  requireValue(signer.role === ROLE && signer.algorithm === ALGORITHM);
  requireExactRecord(signer.trustPolicy, ['id', 'generation', 'digest']);
  requireValue(
    ID_PATTERN.test(signer.trustPolicy.id) &&
      Number.isSafeInteger(signer.trustPolicy.generation) &&
      signer.trustPolicy.generation > 0 &&
      DIGEST_PATTERN.test(signer.trustPolicy.digest),
  );
}

function validateAttestation(attestation) {
  requireExactRecord(attestation, [
    'version',
    'format',
    'subject',
    'signer',
    'signature',
  ]);
  requireValue(
    attestation.version === VERSION && attestation.format === ATTESTATION_FORMAT,
  );
  validateSubject(attestation.subject);
  validateSigner(attestation.signer);
  requireExactRecord(attestation.signature, ['encoding', 'value']);
  requireValue(
    attestation.signature.encoding === SIGNATURE_ENCODING &&
      typeof attestation.signature.value === 'string' &&
      BASE64URL_PATTERN.test(attestation.signature.value),
  );
  const signature = Buffer.from(attestation.signature.value, 'base64url');
  requireValue(
    signature.length === 64 &&
      signature.toString('base64url') === attestation.signature.value,
  );
  return signature;
}

function validateVerifyOptions(options) {
  requireExactRecord(options, [
    'evidenceArtifact',
    'expectedLinkedAuthorityDigest',
    'trustPolicy',
    'expectedTrustPolicyDigest',
  ], 'authenticated-provenance.input-invalid');
  requireValue(
    typeof options.expectedLinkedAuthorityDigest === 'string' &&
      DIGEST_PATTERN.test(options.expectedLinkedAuthorityDigest),
    'authenticated-provenance.input-invalid',
  );
}

export function verifyEvidenceAttestation(attestation, options) {
  try {
    validateVerifyOptions(options);
    const signature = validateAttestation(attestation);
    const policy = validatePolicyAnchor(
      options.trustPolicy,
      options.expectedTrustPolicyDigest,
      'authenticated-provenance.input-invalid',
    );
    requireValue(
      attestation.signer.trustPolicy.id === policy.id &&
        attestation.signer.trustPolicy.generation === policy.generation &&
        attestation.signer.trustPolicy.digest === options.expectedTrustPolicyDigest,
      'authenticated-provenance.policy-anchor-mismatch',
    );
    const policyKey = authorizedPolicyKey(policy, attestation.signer.keyId);
    const parsedKey = publicKeyFromRecord(policyKey.publicKey);
    const expectedSubject = subjectFromEvidence(
      options.evidenceArtifact,
      options.expectedLinkedAuthorityDigest,
    );
    requireValue(
      canonicalEqual(attestation.subject, expectedSubject),
      'authenticated-provenance.subject-mismatch',
    );
    requireValue(
      verify(null, signaturePreimage(attestation), parsedKey.publicKey, signature),
      'authenticated-provenance.signature-invalid',
    );
    return canonicalize({
      version: VERSION,
      attestationValid: true,
      signatureValid: true,
      policyAuthorized: true,
      evidenceArtifactDigest: expectedSubject.evidenceArtifactDigest,
      linkedAuthorityDigest: options.expectedLinkedAuthorityDigest,
      keyId: policyKey.keyId,
      trustPolicyDigest: options.expectedTrustPolicyDigest,
    });
  } catch (error) {
    throw asAuthenticatedProvenanceError(error);
  }
}

function validateAuthenticatedOptions(options) {
  requireExactRecord(options, [
    'expectedLinkedAuthorityDigest',
    'trustPolicy',
    'expectedTrustPolicyDigest',
  ], 'authenticated-provenance.input-invalid');
}

export function verifyLinkedProofWithEvidenceAttestation(request, options) {
  try {
    requireExactRecord(request, ['linkedProofBundle', 'evidenceAttestation'],
      'authenticated-provenance.input-invalid');
    validateAuthenticatedOptions(options);
    let linked;
    try {
      linked = verifyLinkedProofBundle(request.linkedProofBundle, {
        expectedAuthorityDigest: options.expectedLinkedAuthorityDigest,
      });
    } catch {
      throw new AuthenticatedProvenanceError(
        'authenticated-provenance.linked-proof-invalid',
      );
    }
    const attestation = verifyEvidenceAttestation(request.evidenceAttestation, {
      evidenceArtifact: request.linkedProofBundle.evidenceArtifact,
      expectedLinkedAuthorityDigest: options.expectedLinkedAuthorityDigest,
      trustPolicy: options.trustPolicy,
      expectedTrustPolicyDigest: options.expectedTrustPolicyDigest,
    });
    requireValue(
      attestation.evidenceArtifactDigest ===
        request.linkedProofBundle.linkage.evidenceArtifactDigest,
      'authenticated-provenance.subject-mismatch',
    );
    return canonicalize({
      version: VERSION,
      linkedProofStructurallyValid: true,
      attestationValid: attestation.attestationValid,
      signatureValid: attestation.signatureValid,
      policyAuthorized: attestation.policyAuthorized,
      evaluationDecision: linked.decision,
      linkedProofBundleDigest: linked.bundleDigest,
      evidenceArtifactDigest: attestation.evidenceArtifactDigest,
      linkedAuthorityDigest: attestation.linkedAuthorityDigest,
      keyId: attestation.keyId,
      trustPolicyDigest: attestation.trustPolicyDigest,
    });
  } catch (error) {
    throw asAuthenticatedProvenanceError(error);
  }
}
