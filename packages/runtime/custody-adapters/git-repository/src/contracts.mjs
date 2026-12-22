/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize, compareStrings} from '@proof-carrying-workflows/kernel';

import {
  DIGEST_PATTERN,
  HEAD_PATTERN,
  OUTCOMES,
  PROVIDER_KIND,
  PROVIDER_SCOPE,
  VERSION,
} from './constants.mjs';
import {GitRepositoryCustodyError} from './errors.mjs';

function requireValue(condition, code = 'git-custody.input-invalid') {
  if (!condition) throw new GitRepositoryCustodyError(code);
}

function exactRecord(value, fields) {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value));
  const actual = Object.keys(value).sort(compareStrings);
  const expected = [...fields].sort(compareStrings);
  requireValue(actual.length === expected.length && actual.every((field, index) => field === expected[index]));
}

function head(value) {
  requireValue(value === null || (typeof value === 'string' && HEAD_PATTERN.test(value)));
}

export function canonicalGitRepositoryPublicationReceipt(value) {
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
  ]);
  requireValue(
    value.version === VERSION && OUTCOMES.includes(value.outcome) &&
    typeof value.publicationDigest === 'string' && DIGEST_PATTERN.test(value.publicationDigest) &&
    value.providerKind === PROVIDER_KIND && value.providerScope === PROVIDER_SCOPE &&
    ['none', 'local-pending', 'lost-response-confirmed', 'already-published'].includes(value.recovery) &&
    value.remoteDurability === 'not-asserted' && value.rollbackResistance === 'not-asserted',
  );
  head(value.expectedProviderHead);
  head(value.observedProviderHead);
  head(value.publishedProviderHead);
  if (value.outcome === 'published') requireValue(value.publishedProviderHead !== null);
  else requireValue(value.publishedProviderHead === null);
  return canonicalize(value);
}

export const GIT_REPOSITORY_CUSTODY_PROVIDER_KIND = PROVIDER_KIND;
export const GIT_REPOSITORY_CUSTODY_PROVIDER_SCOPE = PROVIDER_SCOPE;
