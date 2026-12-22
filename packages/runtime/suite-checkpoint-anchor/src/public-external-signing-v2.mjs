/** @copyright Copyright (c) 2026 LindemannRock */
import {verify} from 'node:crypto';

import {canonicalize} from '@proof-carrying-workflows/kernel';
import {publicKeyFromRecord} from '@proof-carrying-workflows/authenticated-provenance/keys';

import {asSuiteCheckpointAnchorError, SuiteCheckpointAnchorError} from './errors.mjs';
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

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function exactSignatureBytes(value) {
  requireValue(value instanceof Uint8Array, 'suite-checkpoint-anchor.signature-invalid');
  const bytes = Buffer.from(value);
  requireValue(bytes.length === 64, 'suite-checkpoint-anchor.signature-invalid');
  return bytes;
}

export async function createSuitePublicCheckpointAnchorWithSigner(request) {
  try {
    requireExactRecord(request, [
      'version', 'storeId', 'checkpoint', 'expectedCheckpointDigest', 'trustPolicy',
      'expectedTrustPolicyDigest', 'expectedSignerKeyId', 'expectedKeyPurpose',
      'expectedKeyNotAfter', 'evaluationTime', 'signer',
    ], 'suite-checkpoint-anchor.input-invalid');
    requireValue(
      request.version === PUBLIC_VERSION && typeof request.signer === 'function',
      'suite-checkpoint-anchor.input-invalid',
    );
    const policy = validateAnchoredSuitePublicCheckpointTrustPolicy(
      request.trustPolicy,
      request.expectedTrustPolicyDigest,
    );
    const policyKey = authorizedSuitePublicCheckpointPolicyKey(policy, {
      keyId: request.expectedSignerKeyId,
      expectedPurpose: request.expectedKeyPurpose,
      expectedNotAfter: request.expectedKeyNotAfter,
      evaluationTime: request.evaluationTime,
    });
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
        keyId: policyKey.keyId,
        role: ROLE,
        algorithm: ALGORITHM,
        purpose: policyKey.purpose,
        notAfter: policyKey.notAfter,
        trustPolicy,
      },
      signature: {encoding: SIGNATURE_ENCODING, value: ''},
    });
    const canonicalPreimage = publicSignaturePreimage(unsigned);
    const metadata = deepFreeze(canonicalize({
      version: PUBLIC_VERSION,
      algorithm: ALGORITHM,
      role: ROLE,
      keyId: policyKey.keyId,
      purpose: policyKey.purpose,
      notAfter: policyKey.notAfter,
      trustPolicy,
      storeCommitment: subject.storeCommitment,
      checkpointCommitment: subject.checkpointCommitment,
    }));
    let returned;
    try {
      returned = await request.signer(Buffer.from(canonicalPreimage), metadata);
    } catch {
      throw new SuiteCheckpointAnchorError('suite-checkpoint-anchor.signer-failed');
    }
    const signature = exactSignatureBytes(returned);
    const publicKey = publicKeyFromRecord(policyKey.publicKey).publicKey;
    requireValue(
      verify(null, publicSignaturePreimage(unsigned), publicKey, signature),
      'suite-checkpoint-anchor.signature-invalid',
    );
    return canonicalize({
      ...unsigned,
      signature: {encoding: SIGNATURE_ENCODING, value: signature.toString('base64url')},
    });
  } catch (error) {
    throw asSuiteCheckpointAnchorError(error, 'suite-checkpoint-anchor.input-invalid');
  }
}
