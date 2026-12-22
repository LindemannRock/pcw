/** @copyright Copyright (c) 2026 LindemannRock */
export const VERSION = '1';
export const PUBLICATION_FORMAT = 'proof-carrying-workflows.suite-anchor-publication';
export const PUBLICATION_CONTENT_FORMAT = `${PUBLICATION_FORMAT}-content`;
export const ANCHOR_CONTENT_FORMAT = 'proof-carrying-workflows.suite-checkpoint-anchor-reference-content';
export const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
export const PROVIDER_TOKEN_PATTERN = /^[a-z][a-z0-9.-]{0,63}$/u;
export const PROVIDER_HEAD_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,255}$/u;
export const PUBLICATION_OUTCOMES = Object.freeze([
  'published',
  'pending',
  'diverged',
  'unavailable',
  'cleanup-failed',
]);
