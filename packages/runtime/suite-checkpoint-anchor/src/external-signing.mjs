/** @copyright Copyright (c) 2026 LindemannRock */
import {verify} from 'node:crypto';

import {canonicalize} from '@proof-carrying-workflows/kernel';
import {publicKeyFromRecord} from '@proof-carrying-workflows/authenticated-provenance/keys';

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
import {asSuiteCheckpointAnchorError, SuiteCheckpointAnchorError} from './errors.mjs';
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

export async function createSuiteCheckpointAnchorWithSigner(request) {
  try {
    requireExactRecord(request, [
      'version',
      'storeId',
      'checkpoint',
      'expectedCheckpointDigest',
      'trustPolicy',
      'expectedTrustPolicyDigest',
      'expectedSignerKeyId',
      'signer',
    ], 'suite-checkpoint-anchor.input-invalid');
    requireValue(
      request.version === VERSION && typeof request.signer === 'function',
      'suite-checkpoint-anchor.input-invalid',
    );
    const policy = validateAnchoredSuiteCheckpointTrustPolicy(
      request.trustPolicy,
      request.expectedTrustPolicyDigest,
    );
    const policyKey = authorizedSuiteCheckpointPolicyKey(policy, request.expectedSignerKeyId);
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
      signer: {
        keyId: policyKey.keyId,
        role: ROLE,
        algorithm: ALGORITHM,
        trustPolicy,
      },
      signature: {encoding: SIGNATURE_ENCODING, value: ''},
    });
    const canonicalPreimage = signaturePreimage(unsigned);
    const metadata = deepFreeze(canonicalize({
      version: VERSION,
      algorithm: ALGORITHM,
      role: ROLE,
      keyId: policyKey.keyId,
      trustPolicy,
      store: subject.store,
      checkpointDigest: subject.checkpointDigest,
    }));
    let returned;
    try {
      returned = await request.signer(Buffer.from(canonicalPreimage), metadata);
    } catch {
      throw new SuiteCheckpointAnchorError('suite-checkpoint-anchor.signer-failed');
    }
    const signature = exactSignatureBytes(returned);
    const verificationPreimage = signaturePreimage(unsigned);
    const publicKey = publicKeyFromRecord(policyKey.publicKey).publicKey;
    requireValue(
      verify(null, verificationPreimage, publicKey, signature),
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
