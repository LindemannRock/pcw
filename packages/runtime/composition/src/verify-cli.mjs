#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */

import {failureEnvelope, parseNamedArguments, readJson, writeJson} from './cli-support.mjs';
import {CompositionError} from './errors.mjs';
import {verifyEvaluationArtifact} from './verify.mjs';

async function main() {
  try {
    const values = parseNamedArguments(process.argv.slice(2), ['artifact']);
    if (Object.keys(values).length !== 1 || !Object.hasOwn(values, 'artifact')) {
      throw new CompositionError('composition.input-invalid');
    }
    writeJson(verifyEvaluationArtifact(await readJson(values.artifact)));
    process.exitCode = 0;
  } catch (error) {
    writeJson(failureEnvelope(error));
    process.exitCode = 2;
  }
}

await main();
