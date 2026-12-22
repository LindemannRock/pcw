/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';

import {
  ALGORITHM,
  ATTESTATION_FORMAT,
  BASE64URL_PATTERN,
  DIGEST_PATTERN,
  ID_PATTERN,
  KEY_ID_PATTERN,
  ROLE,
  SIGNATURE_CONTENT_FORMAT,
  SIGNATURE_ENCODING,
  VERSION,
} from './constants.mjs';
import {canonicalSuiteCheckpointAnchorSubject} from './contracts.mjs';
import {asSuiteCheckpointAnchorError} from './errors.mjs';
import {requireExactRecord, requireValue} from './structure.mjs';

export function canonicalSuiteCheckpointAnchor(anchor) {
  const code = 'suite-checkpoint-anchor.attestation-invalid';
  try {
    requireExactRecord(anchor, ['version', 'format', 'subject', 'signer', 'signature'], code);
    requireValue(anchor.version === VERSION && anchor.format === ATTESTATION_FORMAT, code);
    const subject = canonicalSuiteCheckpointAnchorSubject(anchor.subject);
    requireExactRecord(anchor.signer, ['keyId', 'role', 'algorithm', 'trustPolicy'], code);
    requireValue(
      typeof anchor.signer.keyId === 'string' && KEY_ID_PATTERN.test(anchor.signer.keyId) &&
      anchor.signer.role === ROLE && anchor.signer.algorithm === ALGORITHM,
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
    requireValue(
      signature.length === 64 && signature.toString('base64url') === anchor.signature.value,
      code,
    );
    return {anchor: canonicalize({...anchor, subject}), signature};
  } catch (error) {
    throw asSuiteCheckpointAnchorError(error, code);
  }
}

export function signaturePreimage(anchor) {
  return Buffer.from(stableStringify(canonicalize({
    version: VERSION,
    format: SIGNATURE_CONTENT_FORMAT,
    anchor: {...anchor, signature: {encoding: SIGNATURE_ENCODING, value: ''}},
  })), 'utf8');
}
