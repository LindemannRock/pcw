/** @copyright Copyright (c) 2026 LindemannRock */
import {MacosKeychainSignerError} from './errors.mjs';

export function requireValue(condition, code = 'macos-keychain.input-invalid') {
  if (!condition) throw new MacosKeychainSignerError(code);
}

export function requireExactRecord(value, fields, code = 'macos-keychain.input-invalid') {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value), code);
  const actual = Object.keys(value).sort();
  const expected = [...fields].sort();
  requireValue(actual.length === expected.length && actual.every((field, index) => field === expected[index]), code);
}
