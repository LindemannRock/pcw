/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';

import {asSuiteCheckpointAnchorError} from './errors.mjs';
import {
  canonicalSuitePublicCheckpointAnchorSubject,
  canonicalSuitePublicCheckpointInstant,
} from './public-contracts-v2.mjs';
import {
  ALGORITHM,
  BASE64URL_PATTERN,
  DIGEST_PATTERN,
  ID_PATTERN,
  KEY_ID_PATTERN,
  PILOT_PURPOSE,
  PUBLIC_ATTESTATION_FORMAT,
  PUBLIC_SIGNATURE_CONTENT_FORMAT,
  PUBLIC_VERSION,
  ROLE,
  SIGNATURE_ENCODING,
} from './public-constants-v2.mjs';
import {requireExactRecord, requireValue} from './structure.mjs';

export function canonicalSuitePublicCheckpointAnchor(anchor) {
  const code = 'suite-checkpoint-anchor.public-attestation-invalid';
  try {
    requireExactRecord(anchor, ['version', 'format', 'subject', 'signer', 'signature'], code);
    requireValue(
      anchor.version === PUBLIC_VERSION && anchor.format === PUBLIC_ATTESTATION_FORMAT,
      code,
    );
    canonicalSuitePublicCheckpointInstant(anchor.signer.notAfter, code);
    const subject = canonicalSuitePublicCheckpointAnchorSubject(anchor.subject);
    requireExactRecord(anchor.signer, [
      'keyId', 'role', 'algorithm', 'purpose', 'notAfter', 'trustPolicy',
    ], code);
    requireValue(
      typeof anchor.signer.keyId === 'string' && KEY_ID_PATTERN.test(anchor.signer.keyId) &&
      anchor.signer.role === ROLE && anchor.signer.algorithm === ALGORITHM &&
      anchor.signer.purpose === PILOT_PURPOSE && typeof anchor.signer.notAfter === 'string',
      code,
    );
    requireExactRecord(anchor.signer.trustPolicy, ['id', 'generation', 'digest'], code);
    requireValue(
      typeof anchor.signer.trustPolicy.id === 'string' && ID_PATTERN.test(anchor.signer.trustPolicy.id) &&
      Number.isSafeInteger(anchor.signer.trustPolicy.generation) && anchor.signer.trustPolicy.generation > 0 &&
      typeof anchor.signer.trustPolicy.digest === 'string' && DIGEST_PATTERN.test(anchor.signer.trustPolicy.digest),
      code,
    );
    requireExactRecord(anchor.signature, ['encoding', 'value'], code);
    requireValue(
      anchor.signature.encoding === SIGNATURE_ENCODING &&
      typeof anchor.signature.value === 'string' && BASE64URL_PATTERN.test(anchor.signature.value),
      code,
    );
    const signature = Buffer.from(anchor.signature.value, 'base64url');
    requireValue(signature.length === 64 && signature.toString('base64url') === anchor.signature.value, code);
    return {anchor: canonicalize({...anchor, subject}), signature};
  } catch (error) {
    throw asSuiteCheckpointAnchorError(error, code);
  }
}

export function publicSignaturePreimage(anchor) {
  return Buffer.from(stableStringify(canonicalize({
    version: PUBLIC_VERSION,
    format: PUBLIC_SIGNATURE_CONTENT_FORMAT,
    anchor: {...anchor, signature: {encoding: SIGNATURE_ENCODING, value: ''}},
  })), 'utf8');
}
