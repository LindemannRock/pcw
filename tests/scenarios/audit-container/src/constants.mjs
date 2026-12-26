/** @copyright Copyright (c) 2026 LindemannRock */
export const FORMAT = 'proof-carrying-workflows.audit-container-smoke';
export const VERSION = '1';
export const DEFAULT_IMAGE = 'node:24-bookworm';
export const VALIDATED_PLATFORM = 'linux/amd64';
export const SCENARIOS = Object.freeze([
  'authorized-fix',
  'failed-evidence',
  'out-of-scope-change',
  'stale-evidence',
]);

export const FIXED_ENVIRONMENT = Object.freeze({
  GIT_AUTHOR_DATE: '2001-02-03T04:05:06Z',
  GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_AUTHOR_NAME: 'Fixture Author',
  GIT_COMMITTER_DATE: '2001-02-03T04:05:06Z',
  GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'Fixture Author',
  LANG: 'C.UTF-8',
  LC_ALL: 'C.UTF-8',
  TZ: 'UTC',
});
