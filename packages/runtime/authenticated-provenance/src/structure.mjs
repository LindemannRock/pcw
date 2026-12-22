/** @copyright Copyright (c) 2026 LindemannRock */
import {stableStringify} from '@proof-carrying-workflows/kernel';

import {AuthenticatedProvenanceError} from './errors.mjs';

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function requireValue(
  condition,
  code = 'authenticated-provenance.attestation-invalid',
) {
  if (!condition) throw new AuthenticatedProvenanceError(code);
}

export function requireExactRecord(
  value,
  keys,
  code = 'authenticated-provenance.attestation-invalid',
) {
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
