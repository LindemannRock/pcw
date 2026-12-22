/** @copyright Copyright (c) 2026 LindemannRock */
export const VERSION = '1';
export const REFERENCE_FORMAT = 'proof-carrying-workflows.macos-keychain-signing-key';
export const HELPER_REQUEST_FORMAT = 'proof-carrying-workflows.macos-keychain-helper-request';
export const HELPER_RESPONSE_FORMAT = 'proof-carrying-workflows.macos-keychain-helper-response';
export const CUSTODY = 'macos-keychain-generic-password';
export const EXPORTABILITY = 'exportable';
export const STORAGE_PROTECTION = 'keychain-encrypted-at-rest';
export const ACCESSIBILITY = 'when-unlocked-this-device-only';
export const ALGORITHM = 'ed25519';
export const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
export const KEY_ID_PATTERN = /^ed25519:sha256:[0-9a-f]{64}$/u;
export const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/u;
export const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/u;
export const MAX_HELPER_OUTPUT = 64 * 1024;
export const MAX_HELPER_INPUT = 16 * 1024 * 1024;
export const HELPER_TIMEOUT_MS = 30_000;
