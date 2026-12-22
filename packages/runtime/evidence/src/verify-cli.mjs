#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */

import {failureEnvelope, parseNamedArguments, readJson, writeJson} from './cli-support.mjs';
import {verifyEvidenceRunArtifact} from './verify.mjs';

async function main() {
  try {
    const values = parseNamedArguments(process.argv.slice(2), ['artifact']);
    writeJson(verifyEvidenceRunArtifact(await readJson(values.artifact)));
    process.exitCode = 0;
  } catch (error) {
    writeJson(failureEnvelope(error));
    process.exitCode = 2;
  }
}

await main();
