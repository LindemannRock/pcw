/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize} from '@proof-carrying-workflows/kernel';
import {publicKeyFromRecord} from '@proof-carrying-workflows/authenticated-provenance/keys';

import {
  ACCESSIBILITY,
  ALGORITHM,
  CUSTODY,
  EXPORTABILITY,
  KEY_ID_PATTERN,
  REFERENCE_FORMAT,
  SAFE_ID_PATTERN,
  STORAGE_PROTECTION,
  VERSION,
} from './constants.mjs';
import {asMacosKeychainSignerError} from './errors.mjs';
import {requireExactRecord, requireValue} from './structure.mjs';

export function canonicalMacosKeychainKeyReference(value) {
  const code = 'macos-keychain.reference-invalid';
  try {
    requireExactRecord(value, [
      'version',
      'format',
      'service',
      'account',
      'algorithm',
      'keyId',
      'publicKey',
      'custody',
      'exportability',
      'storageProtection',
      'accessibility',
    ], code);
    requireValue(
      value.version === VERSION && value.format === REFERENCE_FORMAT &&
      typeof value.service === 'string' && SAFE_ID_PATTERN.test(value.service) &&
      typeof value.account === 'string' && SAFE_ID_PATTERN.test(value.account) &&
      value.algorithm === ALGORITHM && typeof value.keyId === 'string' &&
      KEY_ID_PATTERN.test(value.keyId) && value.custody === CUSTODY &&
      value.exportability === EXPORTABILITY &&
      value.storageProtection === STORAGE_PROTECTION &&
      value.accessibility === ACCESSIBILITY,
      code,
    );
    let parsed;
    try {
      parsed = publicKeyFromRecord(value.publicKey);
    } catch {
      throw asMacosKeychainSignerError(null, code);
    }
    requireValue(parsed.keyId === value.keyId, code);
    return canonicalize(value);
  } catch (error) {
    throw asMacosKeychainSignerError(error, code);
  }
}

export function buildMacosKeychainKeyReference({service, account, keyId, publicKey}) {
  return canonicalMacosKeychainKeyReference({
    version: VERSION,
    format: REFERENCE_FORMAT,
    service,
    account,
    algorithm: ALGORITHM,
    keyId,
    publicKey,
    custody: CUSTODY,
    exportability: EXPORTABILITY,
    storageProtection: STORAGE_PROTECTION,
    accessibility: ACCESSIBILITY,
  });
}

export const MACOS_KEYCHAIN_CUSTODY_MODEL = Object.freeze({
  custody: CUSTODY,
  exportability: EXPORTABILITY,
  storageProtection: STORAGE_PROTECTION,
  accessibility: ACCESSIBILITY,
  hardwareBacked: false,
  nonExportable: false,
});
