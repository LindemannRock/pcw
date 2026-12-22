/** @copyright Copyright (c) 2026 LindemannRock */
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {CraftEvidenceError} from './errors.mjs';

export function exact(value, keys, code = 'craft-evidence.input-invalid') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new CraftEvidenceError(code);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new CraftEvidenceError(code);
  }
}

export function requireValue(condition, code = 'craft-evidence.input-invalid') {
  if (!condition) throw new CraftEvidenceError(code);
}

export function canonicalEqual(left, right) {
  return stableStringify(left) === stableStringify(right);
}
