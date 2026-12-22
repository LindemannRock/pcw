/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';
import {ATTESTATION_FORMAT, VERSION} from './constants.mjs';

export function runnerPrivateNetworkSignaturePreimage(value) {
  return Buffer.from(stableStringify(canonicalize({version: VERSION, format: `${ATTESTATION_FORMAT}-signature-content`, attestation: {...value, signature: {encoding: 'base64url', value: ''}}})), 'utf8');
}
