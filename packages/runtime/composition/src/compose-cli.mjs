#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */

import {composeGitEvaluation} from './compose.mjs';
import {
  failureEnvelope,
  parseNamedArguments,
  readJson,
  writeJson,
} from './cli-support.mjs';
import {CompositionError} from './errors.mjs';

async function main() {
  try {
    const values = parseNamedArguments(process.argv.slice(2), [
      'capture',
      'repository',
      'baseline',
      'result',
      'authorization',
      'evidence',
      'claims',
    ]);
    const common = ['capture', 'repository', 'baseline', 'authorization', 'evidence', 'claims'];
    if (common.some((name) => !Object.hasOwn(values, name))) {
      throw new CompositionError('composition.input-invalid');
    }
    if (
      (values.capture === 'working-tree' && Object.hasOwn(values, 'result')) ||
      (values.capture === 'committed-revisions' && !Object.hasOwn(values, 'result')) ||
      !['working-tree', 'committed-revisions'].includes(values.capture)
    ) {
      throw new CompositionError('composition.input-invalid');
    }

    const [authorization, evidence, claims] = await Promise.all([
      readJson(values.authorization),
      readJson(values.evidence),
      readJson(values.claims),
    ]);
    const capture = values.capture === 'working-tree'
      ? {
          mode: 'working-tree',
          repositoryPath: values.repository,
          baselineRevision: values.baseline,
        }
      : {
          mode: 'committed-revisions',
          repositoryPath: values.repository,
          baselineRevision: values.baseline,
          resultRevision: values.result,
        };
    const artifact = await composeGitEvaluation({
      version: '1',
      capture,
      authorization,
      evidence,
      claims,
    });
    writeJson(artifact);
    process.exitCode = artifact.evaluation.decision === 'accept' ? 0 : 1;
  } catch (error) {
    writeJson(failureEnvelope(error));
    process.exitCode = 2;
  }
}

await main();
