#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */

import {readFile} from 'node:fs/promises';
import process from 'node:process';
import {evaluate} from './evaluate.mjs';
import {compareStrings, stableStringify} from './stable-json.mjs';
import {ContractValidationError} from './validation.mjs';

const OPTIONS = new Map([
  ['--repository-state', 'repositoryState'],
  ['--authorization', 'authorization'],
  ['--change-set', 'changeSet'],
  ['--claims', 'claims'],
]);

function invalid(errors) {
  return {
    decision: 'invalid',
    errors: [...errors].sort((left, right) =>
      compareStrings(left.path, right.path) ||
      compareStrings(left.code, right.code) ||
      compareStrings(left.message, right.message),
    ),
    version: '1',
  };
}

function parseArguments(argv) {
  const files = {};
  const errors = [];

  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    const field = OPTIONS.get(option);
    if (field === undefined) {
      errors.push({code: 'cli.unknown-option', message: 'Unknown CLI option.', path: 'cli'});
      continue;
    }

    const file = argv[index + 1];
    if (file === undefined || OPTIONS.has(file)) {
      errors.push({code: 'cli.missing-value', message: `A JSON file is required for ${option}.`, path: `cli.${field}`});
      continue;
    }

    if (Object.hasOwn(files, field)) {
      errors.push({code: 'cli.duplicate-option', message: `${option} can be provided only once.`, path: `cli.${field}`});
    } else {
      files[field] = file;
    }
    index += 1;
  }

  for (const field of OPTIONS.values()) {
    if (!Object.hasOwn(files, field)) {
      errors.push({code: 'cli.required-option', message: 'Required CLI option is missing.', path: `cli.${field}`});
    }
  }

  return {errors, files};
}

async function readJson(file, field) {
  let source;
  try {
    source = await readFile(file, 'utf8');
  } catch {
    throw {
      code: 'cli.file-read',
      message: `Unable to read the ${field} JSON file.`,
      path: `cli.${field}`,
    };
  }

  try {
    return JSON.parse(source);
  } catch {
    throw {
      code: 'cli.json-parse',
      message: `The ${field} file does not contain valid JSON.`,
      path: `cli.${field}`,
    };
  }
}

async function main() {
  const {errors, files} = parseArguments(process.argv.slice(2));
  if (errors.length > 0) {
    process.stdout.write(stableStringify(invalid(errors)));
    process.exitCode = 2;
    return;
  }

  try {
    const input = {};
    const fileErrors = [];
    for (const field of ['repositoryState', 'authorization', 'changeSet', 'claims']) {
      try {
        input[field] = await readJson(files[field], field);
      } catch (error) {
        fileErrors.push(error);
      }
    }
    if (fileErrors.length > 0) {
      process.stdout.write(stableStringify(invalid(fileErrors)));
      process.exitCode = 2;
      return;
    }

    const result = evaluate(input);
    process.stdout.write(stableStringify(result));
    process.exitCode = result.decision === 'accept' ? 0 : 1;
  } catch (error) {
    const result = error instanceof ContractValidationError
      ? invalid(error.issues)
      : invalid([{
          code: 'kernel.internal-error',
          message: 'The kernel could not complete the evaluation.',
          path: 'kernel',
        }]);
    process.stdout.write(stableStringify(result));
    process.exitCode = 2;
  }
}

await main();
