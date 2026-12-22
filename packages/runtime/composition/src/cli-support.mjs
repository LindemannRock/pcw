/** @copyright Copyright (c) 2026 LindemannRock */
import {readFile} from 'node:fs/promises';

import {stableStringify} from '@proof-carrying-workflows/kernel';

import {VERSION} from './constants.mjs';
import {CompositionError} from './errors.mjs';

export function parseNamedArguments(argv, names) {
  const allowed = new Set(names);
  const values = {};
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (
      typeof flag !== 'string' ||
      !flag.startsWith('--') ||
      !allowed.has(flag.slice(2)) ||
      Object.hasOwn(values, flag.slice(2)) ||
      typeof value !== 'string' ||
      value.length === 0 ||
      value.startsWith('--')
    ) {
      throw new CompositionError('composition.input-invalid');
    }
    values[flag.slice(2)] = value;
  }
  return values;
}

export async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    throw new CompositionError('composition.read-failed');
  }
}

export function writeJson(value) {
  process.stdout.write(stableStringify(value));
}

export function failureEnvelope(error) {
  const portable = error instanceof CompositionError
    ? error
    : new CompositionError('composition.artifact-invalid');
  return {error: portable.toJSON(), version: VERSION};
}
