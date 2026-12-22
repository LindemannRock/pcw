/** @copyright Copyright (c) 2026 LindemannRock */
import {readFile} from 'node:fs/promises';

import {stableStringify} from '@proof-carrying-workflows/kernel';

import {VERSION} from './constants.mjs';
import {asEvidenceRunnerError, EvidenceRunnerError} from './errors.mjs';

export function parseNamedArguments(argv, names) {
  if (argv.length % 2 !== 0) throw new EvidenceRunnerError('evidence.input-invalid');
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
    ) throw new EvidenceRunnerError('evidence.input-invalid');
    values[flag.slice(2)] = value;
  }
  if (Object.keys(values).length !== names.length) {
    throw new EvidenceRunnerError('evidence.input-invalid');
  }
  return values;
}

export async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    throw new EvidenceRunnerError('evidence.read-failed');
  }
}

export function failureEnvelope(error) {
  return {version: VERSION, error: asEvidenceRunnerError(error).toJSON()};
}

export function writeJson(value) {
  process.stdout.write(stableStringify(value));
}
