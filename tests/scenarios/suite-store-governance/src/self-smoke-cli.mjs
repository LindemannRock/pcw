#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {runPcwSelfGovernanceScenario} from './self-smoke.mjs';

function argumentsFrom(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index];
    const value = argv[index + 1];
    if (value === undefined) throw new Error('scenario.arguments-invalid');
    if (name === '--repository') result.repositoryPath = value;
    else if (name === '--baseline') result.baselineRevision = value;
    else if (name === '--current') result.currentRevision = value;
    else if (name === '--temporary-parent') result.temporaryParent = value;
    else throw new Error('scenario.arguments-invalid');
  }
  if (result.repositoryPath === undefined || result.baselineRevision === undefined || result.currentRevision === undefined) {
    throw new Error('scenario.arguments-invalid');
  }
  return result;
}

try {
  const report = await runPcwSelfGovernanceScenario(argumentsFrom(process.argv.slice(2)));
  process.stdout.write(`${stableStringify(report)}\n`);
} catch (error) {
  const code = typeof error?.code === 'string' && /^[-a-z.]+$/u.test(error.code)
    ? error.code
    : typeof error?.message === 'string' && /^[-a-z.]+$/u.test(error.message)
      ? error.message
      : 'scenario.failed';
  process.stderr.write(`${stableStringify({error: code})}\n`);
  process.exitCode = Number.isSafeInteger(error?.exitCode) ? error.exitCode : 3;
}
