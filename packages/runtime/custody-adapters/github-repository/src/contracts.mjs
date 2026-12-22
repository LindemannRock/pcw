/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize, compareStrings} from '@proof-carrying-workflows/kernel';

import {
  BRANCH,
  DIGEST_PATTERN,
  HEAD_PATTERN,
  OUTCOMES,
  PROTECTION_STATES,
  PROVIDER_KIND,
  PUBLIC_PROVIDER_SCOPE,
  PROVIDER_SCOPE,
  RECOVERIES,
  REPOSITORY_ID_PATTERN,
  VERSION,
} from './constants.mjs';
import {GitHubRepositoryCustodyError} from './errors.mjs';

function requireValue(condition, code = 'github-custody.input-invalid') {
  if (!condition) throw new GitHubRepositoryCustodyError(code);
}

function exactRecord(value, fields, code) {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value), code);
  const actual = Object.keys(value).sort(compareStrings);
  const expected = [...fields].sort(compareStrings);
  requireValue(actual.length === expected.length && actual.every((field, index) => field === expected[index]), code);
}

function providerHead(value, code) {
  requireValue(value === null || (typeof value === 'string' && HEAD_PATTERN.test(value)), code);
}

function repositoryId(value, code) {
  const normalized = typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? String(value)
    : value;
  requireValue(typeof normalized === 'string' && REPOSITORY_ID_PATTERN.test(normalized), code);
}

export function canonicalGitHubRepositoryPublicationReceipt(value) {
  const code = 'github-custody.receipt-invalid';
  exactRecord(value, [
    'version',
    'outcome',
    'publicationDigest',
    'providerKind',
    'providerScope',
    'expectedProviderHead',
    'observedProviderHead',
    'publishedProviderHead',
    'recovery',
    'remoteDurability',
    'rollbackResistance',
  ], code);
  requireValue(
    value.version === VERSION && OUTCOMES.includes(value.outcome) &&
    typeof value.publicationDigest === 'string' && DIGEST_PATTERN.test(value.publicationDigest) &&
    value.providerKind === PROVIDER_KIND && value.providerScope === PROVIDER_SCOPE &&
    RECOVERIES.includes(value.recovery) && value.remoteDurability === 'not-asserted' &&
    value.rollbackResistance === 'not-asserted',
    code,
  );
  providerHead(value.expectedProviderHead, code);
  providerHead(value.observedProviderHead, code);
  providerHead(value.publishedProviderHead, code);
  if (value.outcome === 'published') {
    requireValue(
      value.publishedProviderHead !== null && value.observedProviderHead === value.publishedProviderHead,
      code,
    );
  } else requireValue(value.publishedProviderHead === null, code);
  return canonicalize(value);
}

export function canonicalGitHubPublicRepositoryPublicationReceipt(value) {
  const canonical = canonicalGitHubRepositoryPublicationReceipt({
    ...value,
    version: VERSION,
    providerScope: PROVIDER_SCOPE,
  });
  requireValue(value.version === '2' && value.providerScope === PUBLIC_PROVIDER_SCOPE,
    'github-custody.receipt-invalid');
  return canonicalize({...canonical, version: '2', providerScope: PUBLIC_PROVIDER_SCOPE});
}

export function canonicalGitHubRepositoryProtectionObservation(value) {
  const code = 'github-custody.protection-observation-invalid';
  exactRecord(value, [
    'version',
    'providerKind',
    'providerScope',
    'repositoryId',
    'branch',
    'state',
  ], code);
  requireValue(
    value.version === VERSION && value.providerKind === PROVIDER_KIND &&
    value.providerScope === PROVIDER_SCOPE && value.branch === BRANCH &&
    PROTECTION_STATES.includes(value.state),
    code,
  );
  repositoryId(value.repositoryId, code);
  return canonicalize({...value, repositoryId: String(value.repositoryId)});
}

export function canonicalGitHubPublicRepositoryProtectionObservation(value) {
  const canonical = canonicalGitHubRepositoryProtectionObservation({
    ...value,
    version: VERSION,
    providerScope: PROVIDER_SCOPE,
  });
  requireValue(value.version === '2' && value.providerScope === PUBLIC_PROVIDER_SCOPE,
    'github-custody.protection-observation-invalid');
  return canonicalize({...canonical, version: '2', providerScope: PUBLIC_PROVIDER_SCOPE});
}

export const GITHUB_REPOSITORY_CUSTODY_PROVIDER_KIND = PROVIDER_KIND;
export const GITHUB_REPOSITORY_CUSTODY_PROVIDER_SCOPE = PROVIDER_SCOPE;
export const GITHUB_PUBLIC_REPOSITORY_CUSTODY_PROVIDER_SCOPE = PUBLIC_PROVIDER_SCOPE;
export const GITHUB_REPOSITORY_CUSTODY_BRANCH = BRANCH;
