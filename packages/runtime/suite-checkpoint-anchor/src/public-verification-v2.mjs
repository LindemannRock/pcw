/** @copyright Copyright (c) 2026 LindemannRock */
import {verify} from 'node:crypto';

import {canonicalize} from '@proof-carrying-workflows/kernel';
import {publicKeyFromRecord} from '@proof-carrying-workflows/authenticated-provenance/keys';

import {asSuiteCheckpointAnchorError} from './errors.mjs';
import {canonicalSuitePublicCheckpointAnchor, publicSignaturePreimage} from './public-attestation-v2.mjs';
import {
  authorizedSuitePublicCheckpointPolicyKey,
  buildSuitePublicCheckpointAnchorSubject,
  validateAnchoredSuitePublicCheckpointTrustPolicy,
} from './public-contracts-v2.mjs';
import {POLICY_CONTEXTS, PUBLIC_VERSION, ROLE} from './public-constants-v2.mjs';
import {canonicalEqual, requireExactRecord, requireValue} from './structure.mjs';

export function canonicalSuitePublicCheckpointAnchorRecord(value) {
  return canonicalSuitePublicCheckpointAnchor(value).anchor;
}

export function verifySuitePublicCheckpointAnchor(anchorValue, options) {
  try {
    requireExactRecord(options, [
      'storeId', 'checkpoint', 'expectedCheckpointDigest', 'trustPolicy',
      'expectedTrustPolicyDigest', 'expectedKeyPurpose', 'expectedKeyNotAfter',
      'evaluationTime', 'policyContext',
    ], 'suite-checkpoint-anchor.input-invalid');
    requireValue(POLICY_CONTEXTS.includes(options.policyContext), 'suite-checkpoint-anchor.input-invalid');
    const {anchor, signature} = canonicalSuitePublicCheckpointAnchor(anchorValue);
    const policy = validateAnchoredSuitePublicCheckpointTrustPolicy(
      options.trustPolicy,
      options.expectedTrustPolicyDigest,
    );
    const expectedSubject = buildSuitePublicCheckpointAnchorSubject(options);
    const policyReference = {
      id: policy.id,
      generation: policy.generation,
      digest: options.expectedTrustPolicyDigest,
    };
    requireValue(
      canonicalEqual(anchor.signer.trustPolicy, policyReference) &&
      canonicalEqual(anchor.subject.trustPolicy, policyReference),
      'suite-checkpoint-anchor.policy-anchor-mismatch',
    );
    const policyKey = authorizedSuitePublicCheckpointPolicyKey(policy, {
      keyId: anchor.signer.keyId,
      expectedPurpose: options.expectedKeyPurpose,
      expectedNotAfter: options.expectedKeyNotAfter,
      evaluationTime: options.evaluationTime,
    });
    requireValue(
      anchor.signer.purpose === policyKey.purpose && anchor.signer.notAfter === policyKey.notAfter,
      'suite-checkpoint-anchor.key-unauthorized',
    );
    requireValue(canonicalEqual(anchor.subject, expectedSubject), 'suite-checkpoint-anchor.subject-mismatch');
    const publicKey = publicKeyFromRecord(policyKey.publicKey).publicKey;
    requireValue(
      verify(null, publicSignaturePreimage(anchor), publicKey, signature),
      'suite-checkpoint-anchor.signature-invalid',
    );
    return canonicalize({
      version: PUBLIC_VERSION,
      anchorValid: true,
      signatureValid: true,
      policyAuthorized: true,
      role: ROLE,
      keyId: policyKey.keyId,
      purpose: policyKey.purpose,
      notAfter: policyKey.notAfter,
      evaluationTime: options.evaluationTime,
      timeSource: 'caller-supplied-not-trusted',
      storeCommitment: expectedSubject.storeCommitment,
      checkpointCommitment: expectedSubject.checkpointCommitment,
      trustPolicy: policyReference,
      policyContext: options.policyContext,
      policyCurrentness: 'not-asserted',
      archivedMeaning: options.policyContext === 'archived'
        ? 'valid-under-explicitly-supplied-unexpired-archived-policy-at-caller-time'
        : 'not-applicable',
      subject: expectedSubject,
    });
  } catch (error) {
    throw asSuiteCheckpointAnchorError(error);
  }
}

export function verifySuitePublicCheckpointAnchorSignature(anchorValue, {
  trustPolicy,
  expectedTrustPolicyDigest,
  expectedKeyPurpose,
  expectedKeyNotAfter,
  evaluationTime,
  policyContext,
}) {
  try {
    requireValue(POLICY_CONTEXTS.includes(policyContext), 'suite-checkpoint-anchor.input-invalid');
    const {anchor, signature} = canonicalSuitePublicCheckpointAnchor(anchorValue);
    const policy = validateAnchoredSuitePublicCheckpointTrustPolicy(trustPolicy, expectedTrustPolicyDigest);
    const reference = {id: policy.id, generation: policy.generation, digest: expectedTrustPolicyDigest};
    requireValue(
      canonicalEqual(anchor.subject.trustPolicy, reference) && canonicalEqual(anchor.signer.trustPolicy, reference),
      'suite-checkpoint-anchor.policy-anchor-mismatch',
    );
    const key = authorizedSuitePublicCheckpointPolicyKey(policy, {
      keyId: anchor.signer.keyId,
      expectedPurpose: expectedKeyPurpose,
      expectedNotAfter: expectedKeyNotAfter,
      evaluationTime,
    });
    requireValue(anchor.signer.purpose === key.purpose && anchor.signer.notAfter === key.notAfter,
      'suite-checkpoint-anchor.key-unauthorized');
    requireValue(
      verify(null, publicSignaturePreimage(anchor), publicKeyFromRecord(key.publicKey).publicKey, signature),
      'suite-checkpoint-anchor.signature-invalid',
    );
    return canonicalize({
      version: PUBLIC_VERSION,
      signatureValid: true,
      policyAuthorized: true,
      keyId: key.keyId,
      purpose: key.purpose,
      notAfter: key.notAfter,
      evaluationTime,
      timeSource: 'caller-supplied-not-trusted',
      subject: anchor.subject,
      policyContext,
      checkpointPayloadMatched: 'not-asserted',
    });
  } catch (error) {
    throw asSuiteCheckpointAnchorError(error);
  }
}
