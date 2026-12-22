/** @copyright Copyright (c) 2026 LindemannRock */
import {compareStrings, stableStringify} from '@proof-carrying-workflows/kernel';

import {CompositionError} from './errors.mjs';

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function requireExactRecord(value, keys, code = 'composition.artifact-invalid') {
  if (!isRecord(value)) {
    throw new CompositionError(code);
  }

  const actual = Object.keys(value).sort(compareStrings);
  const expected = [...keys].sort(compareStrings);
  if (stableStringify(actual) !== stableStringify(expected)) {
    throw new CompositionError(code);
  }
}

export function canonicalEqual(left, right) {
  return stableStringify(left) === stableStringify(right);
}

export function compareSelectors(left, right) {
  return compareStrings(left?.kind, right?.kind) || compareStrings(left?.value, right?.value);
}

export function compareChanges(left, right) {
  return compareStrings(left?.path, right?.path) || compareStrings(left?.action, right?.action);
}
