/** @copyright Copyright (c) 2026 LindemannRock */
export const VERSION = '1';
export const POLICY_FORMAT = 'proof-carrying-workflows.suite-checkpoint-anchor-trust-policy';
export const POLICY_CONTENT_FORMAT = `${POLICY_FORMAT}-content`;
export const SUBJECT_FORMAT = 'proof-carrying-workflows.suite-checkpoint-anchor-subject';
export const ATTESTATION_FORMAT = 'proof-carrying-workflows.suite-checkpoint-anchor';
export const SIGNATURE_CONTENT_FORMAT = `${ATTESTATION_FORMAT}-signature-content`;
export const ROLE = 'suite-store-checkpoint-anchor';
export const ALGORITHM = 'ed25519';
export const SIGNATURE_ENCODING = 'base64url';
export const POLICY_CONTEXTS = Object.freeze(['external-selection', 'archived']);
export const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
export const KEY_ID_PATTERN = /^ed25519:sha256:[0-9a-f]{64}$/u;
export const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/u;
