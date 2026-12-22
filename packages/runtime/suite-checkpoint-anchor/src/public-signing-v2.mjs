/** @copyright Copyright (c) 2026 LindemannRock */
import {createPublicKey, KeyObject, sign} from 'node:crypto';

import {canonicalize} from '@proof-carrying-workflows/kernel';
import {
  keyIdFromPublicKey,
  publicKeyRecordFromKey,
} from '@proof-carrying-workflows/authenticated-provenance/keys';

import {asSuiteCheckpointAnchorError} from './errors.mjs';
import {publicSignaturePreimage} from './public-attestation-v2.mjs';
import {
  authorizedSuitePublicCheckpointPolicyKey,
  buildSuitePublicCheckpointAnchorSubject,
  validateAnchoredSuitePublicCheckpointTrustPolicy,
} from './public-contracts-v2.mjs';
import {
  ALGORITHM,
  PUBLIC_ATTESTATION_FORMAT,
  PUBLIC_VERSION,
  ROLE,
  SIGNATURE_ENCODING,
} from './public-constants-v2.mjs';
import {requireExactRecord, requireValue} from './structure.mjs';

export function createSuitePublicCheckpointAnchor(request) {
  try {
    requireExactRecord(request, [
      'version', 'storeId', 'checkpoint', 'expectedCheckpointDigest', 'trustPolicy',
      'expectedTrustPolicyDigest', 'expectedKeyPurpose', 'expectedKeyNotAfter',
      'evaluationTime', 'privateKey',
    ], 'suite-checkpoint-anchor.input-invalid');
    requireValue(
      request.version === PUBLIC_VERSION && request.privateKey instanceof KeyObject &&
      request.privateKey.type === 'private' && request.privateKey.asymmetricKeyType === ALGORITHM,
      'suite-checkpoint-anchor.key-invalid',
    );
    const policy = validateAnchoredSuitePublicCheckpointTrustPolicy(
      request.trustPolicy,
      request.expectedTrustPolicyDigest,
    );
    const publicKey = createPublicKey(request.privateKey);
    const keyId = keyIdFromPublicKey(publicKey);
    const policyKey = authorizedSuitePublicCheckpointPolicyKey(policy, {
      keyId,
      expectedPurpose: request.expectedKeyPurpose,
      expectedNotAfter: request.expectedKeyNotAfter,
      evaluationTime: request.evaluationTime,
    });
    requireValue(
      publicKeyRecordFromKey(publicKey).value === policyKey.publicKey.value,
      'suite-checkpoint-anchor.key-unauthorized',
    );
    const subject = buildSuitePublicCheckpointAnchorSubject(request);
    const trustPolicy = {
      id: policy.id,
      generation: policy.generation,
      digest: request.expectedTrustPolicyDigest,
    };
    const unsigned = canonicalize({
      version: PUBLIC_VERSION,
      format: PUBLIC_ATTESTATION_FORMAT,
      subject,
      signer: {
        keyId,
        role: ROLE,
        algorithm: ALGORITHM,
        purpose: policyKey.purpose,
        notAfter: policyKey.notAfter,
        trustPolicy,
      },
      signature: {encoding: SIGNATURE_ENCODING, value: ''},
    });
    const value = sign(null, publicSignaturePreimage(unsigned), request.privateKey).toString('base64url');
    return canonicalize({...unsigned, signature: {encoding: SIGNATURE_ENCODING, value}});
  } catch (error) {
    throw asSuiteCheckpointAnchorError(error, 'suite-checkpoint-anchor.input-invalid');
  }
}
