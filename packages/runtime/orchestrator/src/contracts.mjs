/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize} from '@proof-carrying-workflows/kernel';
import {
  AUTHORITY_FORMAT,
  DIGEST_PATTERN,
  ID_PATTERN,
  PROFILE_FORMAT,
  SNAPSHOT_PATTERN,
  VERSION,
} from './constants.mjs';
import {digestRecord} from './digests.mjs';
import {OrchestratorError} from './errors.mjs';

const SAFE_TEXT = /^[^\u0000-\u001f\u007f]{1,160}$/u;
const ABSOLUTE_PATH_LIKE = /^(?:\/|\\|[A-Za-z]:[\\/])/u;

function record(value, keys, code) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new OrchestratorError(code);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new OrchestratorError(code);
  }
}

function id(value, code) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) throw new OrchestratorError(code);
}

function text(value, code) {
  if (typeof value !== 'string' || value.trim() !== value || !SAFE_TEXT.test(value) || ABSOLUTE_PATH_LIKE.test(value)) {
    throw new OrchestratorError(code);
  }
}

export function validateProfile(value) {
  record(value, ['format', 'version', 'id', 'displayName', 'workflows'], 'profile.invalid');
  if (value.format !== PROFILE_FORMAT || value.version !== VERSION) throw new OrchestratorError('profile.version');
  id(value.id, 'profile.id');
  text(value.displayName, 'profile.display-name');
  if (!Array.isArray(value.workflows) || value.workflows.length === 0) throw new OrchestratorError('profile.workflows');
  const seen = new Set();
  for (const workflow of value.workflows) {
    record(workflow, ['id', 'displayName'], 'profile.workflow-invalid');
    id(workflow.id, 'profile.workflow-id');
    text(workflow.displayName, 'profile.workflow-display-name');
    if (seen.has(workflow.id)) throw new OrchestratorError('profile.workflow-duplicate');
    seen.add(workflow.id);
  }
  return canonicalize(value);
}

export function computeProfileDigest(value) {
  return digestRecord(validateProfile(value));
}

export function validateAuthority(value) {
  record(value, [
    'format',
    'version',
    'id',
    'profileId',
    'profileDigest',
    'workflowId',
    'baselineSnapshot',
    'domainAuthorityDigest',
  ], 'authority.invalid');
  if (value.format !== AUTHORITY_FORMAT || value.version !== VERSION) throw new OrchestratorError('authority.version');
  id(value.id, 'authority.id');
  id(value.profileId, 'authority.profile-id');
  id(value.workflowId, 'authority.workflow-id');
  if (!DIGEST_PATTERN.test(value.profileDigest)) throw new OrchestratorError('authority.profile-digest');
  if (!DIGEST_PATTERN.test(value.domainAuthorityDigest)) throw new OrchestratorError('authority.domain-digest');
  if (typeof value.baselineSnapshot !== 'string' || !SNAPSHOT_PATTERN.test(value.baselineSnapshot)) {
    throw new OrchestratorError('authority.baseline');
  }
  return canonicalize(value);
}

export function computeAuthorityDigest(value) {
  return digestRecord(validateAuthority(value));
}
