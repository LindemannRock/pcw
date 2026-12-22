#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */

import {stableStringify} from '@proof-carrying-workflows/kernel';

import {captureGitTransition} from './capture.mjs';
import {GitAdapterError, asGitAdapterError} from './errors.mjs';

const OPTION_FIELDS = new Map([
  ['--baseline', 'baselineRevision'],
  ['--repository', 'repositoryPath'],
  ['--result', 'resultRevision'],
]);

function parseArguments(argumentsList) {
  const parsed = {};

  for (let index = 0; index < argumentsList.length; index += 2) {
    const option = argumentsList[index];
    const value = argumentsList[index + 1];
    const field = OPTION_FIELDS.get(option);

    if (field === undefined || value === undefined || Object.hasOwn(parsed, field)) {
      throw new GitAdapterError('adapter.argument-invalid');
    }
    parsed[field] = value;
  }

  if (Object.keys(parsed).length !== OPTION_FIELDS.size) {
    throw new GitAdapterError('adapter.argument-invalid');
  }

  return parsed;
}

function failureEnvelope(error) {
  return {
    version: '1',
    error: error.toJSON(),
  };
}

try {
  const options = parseArguments(process.argv.slice(2));
  const capture = await captureGitTransition(options);
  process.stdout.write(stableStringify(capture));
} catch (error) {
  const portableError = asGitAdapterError(error);
  process.stdout.write(stableStringify(failureEnvelope(portableError)));
  process.exitCode = 2;
}
