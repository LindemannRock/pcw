/** @copyright Copyright (c) 2026 LindemannRock */
import {stableStringify} from '@proof-carrying-workflows/kernel';

import {fail} from './errors.mjs';

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function requireValue(condition, code = 'external-runtime.invalid') {
  if (!condition) fail(code);
}

export function requireExactRecord(value, keys, code = 'external-runtime.invalid') {
  requireValue(isRecord(value), code);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  requireValue(actual.length === expected.length && actual.every((key, index) => key === expected[index]), code);
}

export function canonicalEqual(left, right) {
  return stableStringify(left) === stableStringify(right);
}

export function requireUniqueOrderedIds(records, validate, code = 'external-runtime.invalid') {
  requireValue(Array.isArray(records) && records.length > 0, code);
  const seen = new Set();
  return records.map((record, index) => {
    const value = validate(record, index);
    requireValue(!seen.has(value.id), code);
    seen.add(value.id);
    return value;
  });
}
