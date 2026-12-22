/** @copyright Copyright (c) 2026 LindemannRock */
import {createPublicKey, KeyObject} from 'node:crypto';

import {
  ALGORITHM,
  BASE64URL_PATTERN,
  KEY_ID_PATTERN,
  PUBLIC_KEY_FORMAT,
} from './constants.mjs';
import {sha256Digest} from './digests.mjs';
import {asAuthenticatedProvenanceError} from './errors.mjs';
import {requireExactRecord, requireValue} from './structure.mjs';

function requireEd25519PublicKey(publicKey, code) {
  requireValue(publicKey instanceof KeyObject, code);
  requireValue(
    publicKey.type === 'public' && publicKey.asymmetricKeyType === ALGORITHM,
    code,
  );
  return publicKey;
}

export function canonicalPublicKeyDer(publicKey, code = 'authenticated-provenance.key-invalid') {
  try {
    return Buffer.from(requireEd25519PublicKey(publicKey, code).export({
      format: 'der',
      type: 'spki',
    }));
  } catch (error) {
    throw asAuthenticatedProvenanceError(error, code);
  }
}

function keyIdFromDer(der) {
  const digest = sha256Digest(Buffer.concat([
    Buffer.from('proof-carrying-workflows\0ed25519-public-key-id\0v1\0', 'utf8'),
    der,
  ])).slice('sha256:'.length);
  return `ed25519:sha256:${digest}`;
}

export function keyIdFromPublicKey(publicKey) {
  return keyIdFromDer(canonicalPublicKeyDer(publicKey));
}

export function publicKeyRecordFromKey(publicKey) {
  return {
    format: PUBLIC_KEY_FORMAT,
    value: canonicalPublicKeyDer(publicKey).toString('base64url'),
  };
}

export function publicKeyFromRecord(record, code = 'authenticated-provenance.policy-invalid') {
  try {
    requireExactRecord(record, ['format', 'value'], code);
    requireValue(
      record.format === PUBLIC_KEY_FORMAT &&
        typeof record.value === 'string' &&
        BASE64URL_PATTERN.test(record.value),
      code,
    );
    const der = Buffer.from(record.value, 'base64url');
    requireValue(der.length > 0 && der.toString('base64url') === record.value, code);
    const publicKey = createPublicKey({key: der, format: 'der', type: 'spki'});
    requireEd25519PublicKey(publicKey, code);
    const canonicalDer = canonicalPublicKeyDer(publicKey, code);
    requireValue(canonicalDer.equals(der), code);
    return {der, keyId: keyIdFromDer(der), publicKey};
  } catch (error) {
    throw asAuthenticatedProvenanceError(error, code);
  }
}

export function validateKeyId(value, code) {
  requireValue(typeof value === 'string' && KEY_ID_PATTERN.test(value), code);
}
