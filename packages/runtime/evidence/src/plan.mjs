/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';
import {isAbsolute} from 'node:path';

import {
  canonicalize,
  getPathError,
  stableStringify,
} from '@proof-carrying-workflows/kernel';

import {
  DIGEST_PATTERN,
  ID_PATTERN,
  PLAN_LIMITS,
  SNAPSHOT_PATTERN,
  VERSION,
} from './constants.mjs';
import {EvidenceRunnerError} from './errors.mjs';
import {isRecord, requireExactRecord} from './structure.mjs';

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u;
const ENVIRONMENT_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/u;

function invalid() {
  throw new EvidenceRunnerError('evidence.plan-invalid');
}

function validBoundedString(value, maximum, {allowEmpty = false} = {}) {
  return (
    typeof value === 'string' &&
    (allowEmpty || value.length > 0) &&
    value.length <= maximum &&
    !CONTROL_CHARACTERS.test(value)
  );
}

function validateEnvironment(environment) {
  if (!isRecord(environment)) invalid();
  const entries = Object.entries(environment);
  if (entries.length > PLAN_LIMITS.maxEnvironmentEntries) invalid();
  for (const [key, value] of entries) {
    if (
      key.length > PLAN_LIMITS.maxEnvironmentKeyLength ||
      !ENVIRONMENT_KEY.test(key) ||
      !validBoundedString(value, PLAN_LIMITS.maxEnvironmentValueLength, {allowEmpty: true})
    ) invalid();
  }
}

function validateCheck(check) {
  requireExactRecord(check, [
    'id',
    'executable',
    'arguments',
    'workingDirectory',
    'environment',
    'timeoutMilliseconds',
    'maxOutputBytes',
  ], 'evidence.plan-invalid');
  if (!ID_PATTERN.test(check.id)) invalid();

  requireExactRecord(check.executable, ['path', 'sha256'], 'evidence.plan-invalid');
  if (
    !validBoundedString(check.executable.path, PLAN_LIMITS.maxPathLength) ||
    !isAbsolute(check.executable.path) ||
    !DIGEST_PATTERN.test(check.executable.sha256)
  ) invalid();

  if (!Array.isArray(check.arguments) || check.arguments.length > PLAN_LIMITS.maxArguments) invalid();
  for (const argument of check.arguments) {
    if (!validBoundedString(argument, PLAN_LIMITS.maxArgumentLength, {allowEmpty: true})) invalid();
  }

  if (
    !validBoundedString(check.workingDirectory, PLAN_LIMITS.maxPathLength) ||
    (check.workingDirectory !== '.' && getPathError(check.workingDirectory) !== null)
  ) invalid();
  validateEnvironment(check.environment);

  if (
    !Number.isSafeInteger(check.timeoutMilliseconds) ||
    check.timeoutMilliseconds < 1 ||
    check.timeoutMilliseconds > PLAN_LIMITS.maxTimeoutMilliseconds ||
    !Number.isSafeInteger(check.maxOutputBytes) ||
    check.maxOutputBytes < 0 ||
    check.maxOutputBytes > PLAN_LIMITS.maxOutputBytes
  ) invalid();
}

export function validateAndNormalizePlan(plan) {
  try {
    requireExactRecord(
      plan,
      ['version', 'id', 'authorizationId', 'baselineSnapshot', 'checks'],
      'evidence.plan-invalid',
    );
    if (
      plan.version !== VERSION ||
      !ID_PATTERN.test(plan.id) ||
      !ID_PATTERN.test(plan.authorizationId) ||
      !SNAPSHOT_PATTERN.test(plan.baselineSnapshot) ||
      !Array.isArray(plan.checks) ||
      plan.checks.length === 0 ||
      plan.checks.length > PLAN_LIMITS.maxChecks
    ) invalid();

    const ids = new Set();
    for (const check of plan.checks) {
      validateCheck(check);
      if (ids.has(check.id)) invalid();
      ids.add(check.id);
    }
    return canonicalize(plan);
  } catch (error) {
    if (error instanceof EvidenceRunnerError) throw error;
    invalid();
  }
}

export function digestValue(value) {
  return `sha256:${createHash('sha256').update(stableStringify(value), 'utf8').digest('hex')}`;
}
