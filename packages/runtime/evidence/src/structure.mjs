/** @copyright Copyright (c) 2026 LindemannRock */
import {stableStringify} from '@proof-carrying-workflows/kernel';

import {EvidenceRunnerError} from './errors.mjs';

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function requireExactRecord(value, keys, code = 'evidence.artifact-invalid') {
  if (!isRecord(value)) throw new EvidenceRunnerError(code);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (stableStringify(actual) !== stableStringify(expected)) {
    throw new EvidenceRunnerError(code);
  }
}

export function requireValue(condition, code = 'evidence.artifact-invalid') {
  if (!condition) throw new EvidenceRunnerError(code);
}

export function canonicalEqual(left, right) {
  return stableStringify(left) === stableStringify(right);
}
