/** @copyright Copyright (c) 2026 LindemannRock */
import {stableStringify} from '@proof-carrying-workflows/kernel';

import {LinkedProofError} from './errors.mjs';

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function requireValue(condition, code = 'linked-proof.bundle-invalid') {
  if (!condition) throw new LinkedProofError(code);
}

export function requireExactRecord(value, keys, code = 'linked-proof.bundle-invalid') {
  requireValue(isRecord(value), code);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  requireValue(
    actual.length === expected.length &&
      actual.every((key, index) => key === expected[index]),
    code,
  );
}

export function canonicalEqual(left, right) {
  return stableStringify(left) === stableStringify(right);
}
