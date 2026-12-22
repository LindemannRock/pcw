/** @copyright Copyright (c) 2026 LindemannRock */
import {createPublicKey, KeyObject, sign} from 'node:crypto';

import {canonicalize} from '@proof-carrying-workflows/kernel';

import {
  ALGORITHM,
  ATTESTATION_FORMAT,
  DIGEST_PATTERN,
  ROLE,
  SIGNATURE_ENCODING,
  VERSION,
} from './constants.mjs';
import {asAuthenticatedProvenanceError} from './errors.mjs';
import {keyIdFromPublicKey, publicKeyRecordFromKey} from './keys.mjs';
import {authorizedPolicyKey, validatePolicyAnchor} from './policy.mjs';
import {signaturePreimage} from './preimage.mjs';
import {requireExactRecord, requireValue} from './structure.mjs';
import {subjectFromEvidence} from './subject.mjs';

function validatePrivateKey(privateKey) {
  requireValue(
    privateKey instanceof KeyObject &&
      privateKey.type === 'private' &&
      privateKey.asymmetricKeyType === ALGORITHM,
    'authenticated-provenance.key-invalid',
  );
  return privateKey;
}

export function createEvidenceAttestation(request) {
  try {
    requireExactRecord(request, [
      'version',
      'evidenceArtifact',
      'expectedLinkedAuthorityDigest',
      'trustPolicy',
      'expectedTrustPolicyDigest',
      'privateKey',
    ], 'authenticated-provenance.input-invalid');
    requireValue(
      request.version === VERSION &&
        typeof request.expectedLinkedAuthorityDigest === 'string' &&
        DIGEST_PATTERN.test(request.expectedLinkedAuthorityDigest),
      'authenticated-provenance.input-invalid',
    );
    const privateKey = validatePrivateKey(request.privateKey);
    const policy = validatePolicyAnchor(
      request.trustPolicy,
      request.expectedTrustPolicyDigest,
      'authenticated-provenance.input-invalid',
    );
    const publicKey = createPublicKey(privateKey);
    const keyId = keyIdFromPublicKey(publicKey);
    const policyKey = authorizedPolicyKey(policy, keyId);
    requireValue(
      publicKeyRecordFromKey(publicKey).value === policyKey.publicKey.value,
      'authenticated-provenance.key-unauthorized',
    );
    const unsigned = canonicalize({
      version: VERSION,
      format: ATTESTATION_FORMAT,
      subject: subjectFromEvidence(
        request.evidenceArtifact,
        request.expectedLinkedAuthorityDigest,
      ),
      signer: {
        keyId,
        role: ROLE,
        algorithm: ALGORITHM,
        trustPolicy: {
          id: policy.id,
          generation: policy.generation,
          digest: request.expectedTrustPolicyDigest,
        },
      },
      signature: {encoding: SIGNATURE_ENCODING, value: ''},
    });
    const signature = sign(null, signaturePreimage(unsigned), privateKey);
    requireValue(signature.length === 64, 'authenticated-provenance.signature-invalid');
    return canonicalize({
      ...unsigned,
      signature: {
        encoding: SIGNATURE_ENCODING,
        value: signature.toString('base64url'),
      },
    });
  } catch (error) {
    throw asAuthenticatedProvenanceError(
      error,
      'authenticated-provenance.input-invalid',
    );
  }
}
