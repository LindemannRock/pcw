/** @copyright Copyright (c) 2026 LindemannRock */
export const VERSION = '1';
export const POLICY_FORMAT =
  'proof-carrying-workflows.evidence-runner-trust-policy';
export const POLICY_PREIMAGE_FORMAT =
  'proof-carrying-workflows.evidence-runner-trust-policy-content';
export const ATTESTATION_FORMAT =
  'proof-carrying-workflows.evidence-runner-attestation';
export const SIGNATURE_PREIMAGE_FORMAT =
  'proof-carrying-workflows.evidence-runner-attestation-signature-content';
export const PUBLIC_KEY_FORMAT = 'spki-der-base64url';
export const ALGORITHM = 'ed25519';
export const ROLE = 'evidence-runner';
export const SIGNATURE_ENCODING = 'base64url';
export const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
export const KEY_ID_PATTERN = /^ed25519:sha256:[0-9a-f]{64}$/u;
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
export const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/u;
