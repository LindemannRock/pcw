/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize, compareStrings} from '@proof-carrying-workflows/kernel';

import {SuiteAnchorCustodyError} from './errors.mjs';

export function requireValue(condition, code) {
  if (!condition) throw new SuiteAnchorCustodyError(code);
}

export function requireExactRecord(value, fields, code) {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value), code);
  const actual = Object.keys(value).sort(compareStrings);
  const expected = [...fields].sort(compareStrings);
  requireValue(
    actual.length === expected.length && actual.every((field, index) => field === expected[index]),
    code,
  );
}

export function canonicalEqual(left, right) {
  return JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right));
}
