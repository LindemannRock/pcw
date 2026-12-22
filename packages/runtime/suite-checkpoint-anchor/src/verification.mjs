/** @copyright Copyright (c) 2026 LindemannRock */
import {verify} from 'node:crypto';

import {canonicalize} from '@proof-carrying-workflows/kernel';
import {publicKeyFromRecord} from '@proof-carrying-workflows/authenticated-provenance/keys';

import {canonicalSuiteCheckpointAnchor, signaturePreimage} from './attestation-contract.mjs';
import {
  authorizedSuiteCheckpointPolicyKey,
  buildSuiteCheckpointAnchorSubject,
  validateAnchoredSuiteCheckpointTrustPolicy,
} from './contracts.mjs';
import {POLICY_CONTEXTS, ROLE} from './constants.mjs';
import {asSuiteCheckpointAnchorError} from './errors.mjs';
import {canonicalEqual, requireExactRecord, requireValue} from './structure.mjs';

export function canonicalSuiteCheckpointAnchorRecord(value) {
  return canonicalSuiteCheckpointAnchor(value).anchor;
}

export function verifySuiteCheckpointAnchor(anchorValue, options) {
  try {
    requireExactRecord(options, [
      'storeId',
      'checkpoint',
      'expectedCheckpointDigest',
      'trustPolicy',
      'expectedTrustPolicyDigest',
      'policyContext',
    ], 'suite-checkpoint-anchor.input-invalid');
    requireValue(POLICY_CONTEXTS.includes(options.policyContext), 'suite-checkpoint-anchor.input-invalid');
    const {anchor, signature} = canonicalSuiteCheckpointAnchor(anchorValue);
    const policy = validateAnchoredSuiteCheckpointTrustPolicy(
      options.trustPolicy,
      options.expectedTrustPolicyDigest,
    );
    const expectedSubject = buildSuiteCheckpointAnchorSubject(options);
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
    const policyKey = authorizedSuiteCheckpointPolicyKey(policy, anchor.signer.keyId);
    requireValue(canonicalEqual(anchor.subject, expectedSubject), 'suite-checkpoint-anchor.subject-mismatch');
    const publicKey = publicKeyFromRecord(policyKey.publicKey).publicKey;
    requireValue(
      verify(null, signaturePreimage(anchor), publicKey, signature),
      'suite-checkpoint-anchor.signature-invalid',
    );
    return canonicalize({
      version: '1',
      anchorValid: true,
      signatureValid: true,
      policyAuthorized: true,
      role: ROLE,
      keyId: policyKey.keyId,
      checkpointDigest: expectedSubject.checkpointDigest,
      store: expectedSubject.store,
      trustPolicy: policyReference,
      policyContext: options.policyContext,
      policyCurrentness: 'not-asserted',
      archivedMeaning: options.policyContext === 'archived'
        ? 'valid-under-explicitly-supplied-archived-policy'
        : 'not-applicable',
      subject: expectedSubject,
    });
  } catch (error) {
    throw asSuiteCheckpointAnchorError(error);
  }
}
