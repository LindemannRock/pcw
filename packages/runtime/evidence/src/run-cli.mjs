#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */

import {failureEnvelope, parseNamedArguments, readJson, writeJson} from './cli-support.mjs';
import {runGitEvidence} from './run.mjs';

async function main() {
  try {
    const values = parseNamedArguments(process.argv.slice(2), ['repository', 'baseline', 'plan']);
    const artifact = await runGitEvidence({
      repositoryPath: values.repository,
      baselineRevision: values.baseline,
      plan: await readJson(values.plan),
    });
    writeJson(artifact);
    process.exitCode = 0;
  } catch (error) {
    writeJson(failureEnvelope(error));
    process.exitCode = 2;
  }
}

await main();
