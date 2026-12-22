/** @copyright Copyright (c) 2026 LindemannRock */
import {verify} from 'node:crypto';

import {publicKeyFromRecord} from '@proof-carrying-workflows/authenticated-provenance/keys';

import {canonicalMacosKeychainKeyReference} from './contracts.mjs';
import {BASE64URL_PATTERN, VERSION} from './constants.mjs';
import {asMacosKeychainSignerError} from './errors.mjs';
import {invokeMacosKeychainHelper} from './helper.mjs';
import {requireExactRecord, requireValue} from './structure.mjs';

export function createMacosKeychainSigner(request, capabilities = {}) {
  try {
    requireExactRecord(request, ['version', 'helperExecutable', 'expectedHelperDigest', 'reference']);
    requireValue(request.version === VERSION);
    const reference = canonicalMacosKeychainKeyReference(request.reference);
    const helper = {helperExecutable: request.helperExecutable, expectedHelperDigest: request.expectedHelperDigest};
    const publicKey = publicKeyFromRecord(reference.publicKey).publicKey;
    return async (preimage, metadata) => {
      try {
        requireValue(preimage instanceof Uint8Array && preimage.byteLength > 0, 'macos-keychain.signing-input-invalid');
        requireValue(
          metadata !== null && typeof metadata === 'object' && !Array.isArray(metadata) &&
          metadata.algorithm === 'ed25519' && metadata.keyId === reference.keyId,
          'macos-keychain.signing-input-invalid',
        );
        const response = await invokeMacosKeychainHelper(helper, 'sign', {
          service: reference.service,
          account: reference.account,
          expectedKeyId: reference.keyId,
          message: Buffer.from(preimage).toString('base64url'),
        }, capabilities);
        requireValue(
          response.keyId === reference.keyId && typeof response.signature === 'string' &&
          BASE64URL_PATTERN.test(response.signature),
          'macos-keychain.signature-invalid',
        );
        const signature = Buffer.from(response.signature, 'base64url');
        requireValue(
          signature.length === 64 && verify(null, Buffer.from(preimage), publicKey, signature),
          'macos-keychain.signature-invalid',
        );
        return signature;
      } catch (error) {
        throw asMacosKeychainSignerError(error, 'macos-keychain.signing-failed');
      }
    };
  } catch (error) {
    throw asMacosKeychainSignerError(error);
  }
}
