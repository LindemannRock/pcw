/** @copyright Copyright (c) 2026 LindemannRock */
import {createPublicKey, KeyObject, sign} from 'node:crypto';

import {canonicalize} from '@proof-carrying-workflows/kernel';
import {
  keyIdFromPublicKey,
  publicKeyRecordFromKey,
} from '@proof-carrying-workflows/authenticated-provenance/keys';

import {signaturePreimage} from './attestation-contract.mjs';
import {
  authorizedSuiteCheckpointPolicyKey,
  buildSuiteCheckpointAnchorSubject,
  validateAnchoredSuiteCheckpointTrustPolicy,
} from './contracts.mjs';
import {
  ALGORITHM,
  ATTESTATION_FORMAT,
  ROLE,
  SIGNATURE_ENCODING,
  VERSION,
} from './constants.mjs';
import {asSuiteCheckpointAnchorError} from './errors.mjs';
import {requireExactRecord, requireValue} from './structure.mjs';

function signingKey(value) {
  requireValue(
    value instanceof KeyObject && value.type === 'private' && value.asymmetricKeyType === ALGORITHM,
    'suite-checkpoint-anchor.key-invalid',
  );
  return value;
}

export function createSuiteCheckpointAnchor(request) {
  try {
    requireExactRecord(request, [
      'version',
      'storeId',
      'checkpoint',
      'expectedCheckpointDigest',
      'trustPolicy',
      'expectedTrustPolicyDigest',
      'privateKey',
    ], 'suite-checkpoint-anchor.input-invalid');
    requireValue(request.version === VERSION, 'suite-checkpoint-anchor.input-invalid');
    const policy = validateAnchoredSuiteCheckpointTrustPolicy(
      request.trustPolicy,
      request.expectedTrustPolicyDigest,
    );
    const privateKey = signingKey(request.privateKey);
    const publicKey = createPublicKey(privateKey);
    const keyId = keyIdFromPublicKey(publicKey);
    const policyKey = authorizedSuiteCheckpointPolicyKey(policy, keyId);
    requireValue(
      publicKeyRecordFromKey(publicKey).value === policyKey.publicKey.value,
      'suite-checkpoint-anchor.key-unauthorized',
    );
    const subject = buildSuiteCheckpointAnchorSubject(request);
    const trustPolicy = {
      id: policy.id,
      generation: policy.generation,
      digest: request.expectedTrustPolicyDigest,
    };
    const unsigned = canonicalize({
      version: VERSION,
      format: ATTESTATION_FORMAT,
      subject,
      signer: {keyId, role: ROLE, algorithm: ALGORITHM, trustPolicy},
      signature: {encoding: SIGNATURE_ENCODING, value: ''},
    });
    const value = sign(null, signaturePreimage(unsigned), privateKey).toString('base64url');
    return canonicalize({...unsigned, signature: {encoding: SIGNATURE_ENCODING, value}});
  } catch (error) {
    throw asSuiteCheckpointAnchorError(error, 'suite-checkpoint-anchor.input-invalid');
  }
}
