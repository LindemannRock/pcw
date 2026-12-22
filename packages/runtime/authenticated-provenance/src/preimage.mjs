/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';

import {SIGNATURE_PREIMAGE_FORMAT, VERSION} from './constants.mjs';

export function signaturePreimage(attestation) {
  return Buffer.from(stableStringify(canonicalize({
    version: VERSION,
    format: SIGNATURE_PREIMAGE_FORMAT,
    attestation: {
      version: attestation.version,
      format: attestation.format,
      subject: attestation.subject,
      signer: attestation.signer,
      signature: {encoding: attestation.signature.encoding},
    },
  })), 'utf8');
}
