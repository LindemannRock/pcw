/** @copyright Copyright (c) 2026 LindemannRock */
export const VERSION = '1';
export const BUNDLE_FORMAT = 'proof-carrying-workflows.linked-proof-bundle';
export const AUTHORITY_PREIMAGE_FORMAT =
  'proof-carrying-workflows.linked-proof-composite-authority-content';
export const EVIDENCE_RECORD_SET_PREIMAGE_FORMAT =
  'proof-carrying-workflows.linked-proof-evidence-record-set-content';
export const BUNDLE_PREIMAGE_FORMAT =
  'proof-carrying-workflows.linked-proof-bundle-content';
export const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
