/** @copyright Copyright (c) 2026 LindemannRock */
import {
  callGitHubApi,
  canonicalGhExecutable,
  createGitHubApiContext,
} from './api.mjs';
import {
  canonicalGitHubPublicRepositoryProtectionObservation,
  canonicalGitHubRepositoryProtectionObservation,
} from './contracts.mjs';
import {
  BRANCH,
  HEAD_PATTERN,
  OWNER_PATTERN,
  PROVIDER_KIND,
  PROVIDER_SCOPE,
  PUBLIC_PROVIDER_SCOPE,
  REF,
  REPOSITORY_ID_PATTERN,
  REPOSITORY_PATTERN,
  VERSION,
} from './constants.mjs';
import {asGitHubRepositoryCustodyError, GitHubRepositoryCustodyError} from './errors.mjs';

function requireValue(condition, code = 'github-custody.input-invalid') {
  if (!condition) throw new GitHubRepositoryCustodyError(code);
}

function exactRecord(value, fields) {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value));
  const actual = Object.keys(value).sort();
  const expected = [...fields].sort();
  requireValue(actual.length === expected.length && actual.every((field, index) => field === expected[index]));
}

function normalizeRepositoryId(value) {
  const normalized = typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? String(value)
    : value;
  requireValue(typeof normalized === 'string' && REPOSITORY_ID_PATTERN.test(normalized));
  return normalized;
}

function observation(version, repositoryId, state) {
  const canonical = version === '2'
    ? canonicalGitHubPublicRepositoryProtectionObservation
    : canonicalGitHubRepositoryProtectionObservation;
  return canonical({
    version,
    providerKind: PROVIDER_KIND,
    providerScope: version === '2' ? PUBLIC_PROVIDER_SCOPE : PROVIDER_SCOPE,
    repositoryId,
    branch: BRANCH,
    state,
  });
}

function exactEnabledSetting(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const fields = Object.keys(value);
  return fields.length === 1 && fields[0] === 'enabled' && typeof value.enabled === 'boolean'
    ? value.enabled
    : null;
}

function protectionState(value) {
  const allowForcePushes = exactEnabledSetting(value.allow_force_pushes);
  const allowDeletions = exactEnabledSetting(value.allow_deletions);
  const requiredLinearHistory = exactEnabledSetting(value.required_linear_history);
  if (allowForcePushes === null || allowDeletions === null || requiredLinearHistory === null) {
    return 'unavailable';
  }
  return allowForcePushes === false && allowDeletions === false && requiredLinearHistory === true
    ? 'protected'
    : 'unprotected';
}

async function inspectProtection(request, capabilities, version, visibility) {
  try {
    exactRecord(request, [
      'version',
      'ghExecutable',
      'owner',
      'repository',
      'expectedRepositoryId',
    ]);
    requireValue(
      request.version === version && typeof request.owner === 'string' && OWNER_PATTERN.test(request.owner) &&
      typeof request.repository === 'string' && REPOSITORY_PATTERN.test(request.repository),
    );
    const repositoryId = normalizeRepositoryId(request.expectedRepositoryId);
    const ghExecutable = await canonicalGhExecutable(request.ghExecutable);
    const context = createGitHubApiContext(ghExecutable, capabilities);
    const base = `repos/${request.owner}/${request.repository}`;
    const repositoryResult = await callGitHubApi(context, {method: 'GET', path: base});
    if (!repositoryResult.available) return observation(version, repositoryId, 'unavailable');
    const value = repositoryResult.value;
    const observedIds = new Set();
    if (typeof value.id === 'number' && Number.isSafeInteger(value.id) && value.id > 0) {
      observedIds.add(String(value.id));
    } else if (typeof value.id === 'string' && REPOSITORY_ID_PATTERN.test(value.id)) {
      observedIds.add(value.id);
    }
    if (typeof value.node_id === 'string' && REPOSITORY_ID_PATTERN.test(value.node_id)) {
      observedIds.add(value.node_id);
    }
    requireValue(
      observedIds.has(repositoryId) && value.full_name === `${request.owner}/${request.repository}` &&
      value.private === (visibility === 'private') && value.visibility === visibility,
      'github-custody.repository-mismatch',
    );
    const refResult = await callGitHubApi(context, {
      method: 'GET',
      path: `${base}/git/ref/heads/${BRANCH}`,
    });
    if (!refResult.available || refResult.value.ref !== REF ||
      refResult.value.object === null || typeof refResult.value.object !== 'object' ||
      refResult.value.object.type !== 'commit' || typeof refResult.value.object.sha !== 'string' ||
      !HEAD_PATTERN.test(refResult.value.object.sha)) return observation(version, repositoryId, 'unavailable');
    const protection = await callGitHubApi(context, {
      method: 'GET',
      path: `${base}/branches/${BRANCH}/protection`,
    });
    if (protection.available) return observation(version, repositoryId, protectionState(protection.value));
    if (protection.status === 404) return observation(version, repositoryId, 'unprotected');
    return observation(version, repositoryId, 'unavailable');
  } catch (error) {
    throw asGitHubRepositoryCustodyError(error);
  }
}

export async function inspectGitHubRepositoryProtection(request, capabilities = {}) {
  return inspectProtection(request, capabilities, VERSION, 'private');
}

export async function inspectGitHubPublicRepositoryProtection(request, capabilities = {}) {
  return inspectProtection(request, capabilities, '2', 'public');
}
