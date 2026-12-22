/** @copyright Copyright (c) 2026 LindemannRock */
export const VERSION = '1';
export const PROVIDER_KIND = 'github-repository';
export const PROVIDER_SCOPE = 'github-private-repository';
export const PUBLIC_PROVIDER_SCOPE = 'github-public-repository';
export const HOSTNAME = 'github.com';
export const BRANCH = 'pcw-suite-anchor';
export const REF = `refs/heads/${BRANCH}`;
export const HEAD_PATTERN = /^[0-9a-f]{40}$/u;
export const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
export const OWNER_PATTERN = /^(?=.{1,39}$)[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/u;
export const REPOSITORY_PATTERN = /^(?=.{1,100}$)(?!\.\.?$)[A-Za-z0-9_.-]+$/u;
export const REPOSITORY_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/u;
export const OUTCOMES = Object.freeze(['published', 'pending', 'diverged', 'unavailable']);
export const RECOVERIES = Object.freeze(['none', 'lost-response-confirmed', 'already-published']);
export const PROTECTION_STATES = Object.freeze(['protected', 'unprotected', 'unavailable']);
