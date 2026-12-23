/** @copyright Copyright (c) 2026 LindemannRock */
import {buildSuiteCheckpoint, evaluateExpectationSet} from './evaluation.mjs';
import {validateExpectationSet} from './contracts.mjs';
import {EXPECTATION_SET_FORMAT, VERSION} from './constants.mjs';
import {digestBytes} from './digests.mjs';
import {SuiteStoreError} from './errors.mjs';
import {readSafeRegularFile} from './safe-read.mjs';
import {readSuiteStore} from './store-read.mjs';

export function readExpectationSet(path) {
  return readRequired(path);
}

export function readApprovedRequirements(path, approved, checkpointDigest) {
  return readRequired(path, {approved, checkpointDigest});
}

async function readRequired(path, binding) {
  const bytes = await readSafeRegularFile(path, 'expectations.file-unsafe', 8 * 1024 * 1024);
  if (binding && digestBytes(bytes) !== binding.approved) throw new SuiteStoreError('requirements.digest-mismatch', 3);
  try {
    const text = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
    const parsed = JSON.parse(text);
    let input = parsed;
    if (binding) {
      if (!parsed || Object.keys(parsed).length !== 2 || !Object.hasOwn(parsed, 'expectationSetId') ||
          !Object.hasOwn(parsed, 'expectations')) throw new Error();
      input = {format: EXPECTATION_SET_FORMAT, version: VERSION, checkpointDigest: binding.checkpointDigest, ...parsed};
    }
    const required = validateExpectationSet(input);
    // Every permitted v2 string is an ASCII identifier or digest without
    // whitespace. A repeated key would otherwise silently replace a requirement.
    if (text.replace(/[ \t\r\n]/gu, '') !== JSON.stringify(parsed)) throw new Error();
    return required;
  } catch {
    throw new SuiteStoreError('contract.expectation-set');
  }
}

export async function inspectSuiteStore({storePath}) {
  const {state} = await readSuiteStore(storePath);
  return state;
}

export async function createStoredSuiteCheckpoint({storePath}) {
  return buildSuiteCheckpoint(await inspectSuiteStore({storePath}));
}

export async function evaluateStoredExpectationSet({storePath, expectationSet}) {
  return evaluateExpectationSet(expectationSet, await inspectSuiteStore({storePath}));
}
