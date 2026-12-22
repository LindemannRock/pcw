/** @copyright Copyright (c) 2026 LindemannRock */
import {createPublicKey, KeyObject} from 'node:crypto';

import {publicKeyRecordFromKey, keyIdFromPublicKey} from '@proof-carrying-workflows/authenticated-provenance/keys';

import {buildMacosKeychainKeyReference, canonicalMacosKeychainKeyReference} from './contracts.mjs';
import {asMacosKeychainSignerError} from './errors.mjs';
import {invokeMacosKeychainHelper} from './helper.mjs';
import {requireExactRecord, requireValue} from './structure.mjs';
import {VERSION} from './constants.mjs';

function publicResult(response, service, account) {
  let publicKey;
  try {
    publicKey = createPublicKey({key: Buffer.from(response.publicKey, 'base64url'), format: 'der', type: 'spki'});
  } catch {
    requireValue(false, 'macos-keychain.public-key-invalid');
  }
  requireValue(
    publicKey.asymmetricKeyType === 'ed25519' && keyIdFromPublicKey(publicKey) === response.keyId,
    'macos-keychain.public-key-invalid',
  );
  return buildMacosKeychainKeyReference({
    service,
    account,
    keyId: response.keyId,
    publicKey: publicKeyRecordFromKey(publicKey),
  });
}

function helperOptions(request) {
  return {helperExecutable: request.helperExecutable, expectedHelperDigest: request.expectedHelperDigest};
}

export async function createMacosKeychainKey(request, capabilities = {}) {
  try {
    requireExactRecord(request, ['version', 'helperExecutable', 'expectedHelperDigest', 'service', 'account']);
    requireValue(request.version === VERSION);
    const response = await invokeMacosKeychainHelper(helperOptions(request), 'create', request, capabilities);
    return publicResult(response, request.service, request.account);
  } catch (error) {
    throw asMacosKeychainSignerError(error);
  }
}

export async function importMacosKeychainKey(request, capabilities = {}) {
  try {
    requireExactRecord(request, ['version', 'helperExecutable', 'expectedHelperDigest', 'service', 'account', 'privateKey']);
    requireValue(
      request.version === VERSION && request.privateKey instanceof KeyObject &&
      request.privateKey.type === 'private' && request.privateKey.asymmetricKeyType === 'ed25519',
    );
    const publicKey = createPublicKey(request.privateKey);
    const expectedKeyId = keyIdFromPublicKey(publicKey);
    let privateBytes;
    try {
      privateBytes = Buffer.from(request.privateKey.export({format: 'der', type: 'pkcs8'}));
      const response = await invokeMacosKeychainHelper(helperOptions(request), 'import', {
        service: request.service,
        account: request.account,
        expectedKeyId,
        privateKey: privateBytes.toString('base64url'),
      }, capabilities);
      requireValue(response.keyId === expectedKeyId, 'macos-keychain.key-mismatch');
      return publicResult(response, request.service, request.account);
    } finally {
      privateBytes?.fill(0);
    }
  } catch (error) {
    throw asMacosKeychainSignerError(error);
  }
}

export async function inspectMacosKeychainKey(request, capabilities = {}) {
  try {
    requireExactRecord(request, ['version', 'helperExecutable', 'expectedHelperDigest', 'reference']);
    requireValue(request.version === VERSION);
    const reference = canonicalMacosKeychainKeyReference(request.reference);
    const response = await invokeMacosKeychainHelper(helperOptions(request), 'inspect', {
      service: reference.service,
      account: reference.account,
      expectedKeyId: reference.keyId,
    }, capabilities);
    const observed = publicResult(response, reference.service, reference.account);
    requireValue(JSON.stringify(observed) === JSON.stringify(reference), 'macos-keychain.key-mismatch');
    return observed;
  } catch (error) {
    throw asMacosKeychainSignerError(error);
  }
}

export async function deleteMacosKeychainKey(request, capabilities = {}) {
  try {
    requireExactRecord(request, ['version', 'helperExecutable', 'expectedHelperDigest', 'reference']);
    requireValue(request.version === VERSION);
    const reference = canonicalMacosKeychainKeyReference(request.reference);
    const response = await invokeMacosKeychainHelper(helperOptions(request), 'delete', {
      service: reference.service,
      account: reference.account,
      expectedKeyId: reference.keyId,
    }, capabilities);
    requireValue(response.keyId === reference.keyId, 'macos-keychain.key-mismatch');
    return Object.freeze({deleted: true, keyId: reference.keyId});
  } catch (error) {
    throw asMacosKeychainSignerError(error);
  }
}
