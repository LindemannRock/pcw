/** @copyright Copyright (c) 2026 LindemannRock */
export const VERSION = '1';
export const PROVIDER_KIND = 'git-repository';
export const PROVIDER_SCOPE = 'local-bare-repository';
export const BRANCH = 'pcw-suite-anchor';
export const REF = `refs/heads/${BRANCH}`;
export const HEAD_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
export const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
export const OUTCOMES = Object.freeze([
  'published',
  'pending',
  'diverged',
  'unavailable',
  'cleanup-failed',
]);
