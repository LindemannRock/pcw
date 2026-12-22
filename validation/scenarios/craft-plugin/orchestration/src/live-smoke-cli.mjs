#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */
import {readFile} from 'node:fs/promises';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {runCraftPluginAssessmentPilot} from './run.mjs';

function argumentsMap(values) {
  const result = new Map();
  for (let index = 2; index < values.length; index += 2) {
    if (!values[index]?.startsWith('--') || values[index + 1] === undefined || result.has(values[index])) throw new Error('invocation');
    result.set(values[index], values[index + 1]);
  }
  return result;
}

try {
  const args = argumentsMap(process.argv);
  const required = ['--workspace-root', '--plugin-target', '--adoption'];
  if (args.size !== required.length || required.some((name) => !args.has(name))) throw new Error('invocation');
  const adoptionConfig = JSON.parse(await readFile(args.get('--adoption'), 'utf8'));
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  try {
    const result = await runCraftPluginAssessmentPilot({workspaceRoot: args.get('--workspace-root'), pluginTarget: args.get('--plugin-target'), adoptionConfig, authorityId: 'live-assessment-authority', implementer: 'live-assessment-implementer', validator: 'live-assessment-validator', signal: controller.signal});
    process.stdout.write(stableStringify(result));
  } finally {
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
  }
} catch (error) {
  process.stdout.write(stableStringify({error: error?.code ?? 'craft-assessment.invocation-invalid'}));
  process.exitCode = 2;
}
