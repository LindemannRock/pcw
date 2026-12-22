#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import path from 'node:path';

import {stableStringify} from '@proof-carrying-workflows/kernel';
import {buildDockerRunArguments, requireImageId, selectedImage} from './docker-command.mjs';
import {
  buildHostDockerEnvironment,
  captureHostGuard,
  dockerResidue,
  guardsEqual,
  runFile,
} from './host-guards.mjs';

const execFileAsync = promisify(execFile);

function safeFailureStage(error) {
  try {
    const payload = JSON.parse(typeof error?.stdout === 'string' ? error.stdout : '');
    if (
      payload.code === 'audit-container-smoke.failed' &&
      typeof payload.stage === 'string' &&
      /^(?:[a-z-]+:(?:fixture|implementation|validation|repository-removal|offline-verification|invariants|execution)|runner-infrastructure-failure:(?:artifact-produced|error-evidence-[a-z-]+)|container-setup|startup)$/u.test(payload.stage)
    ) return payload.stage;
  } catch {}
  return undefined;
}

function fail(error) {
  const failure = {
    code: 'audit-container-smoke.failed',
    message: 'The isolated audit smoke run failed.',
    version: '1',
  };
  const stage = safeFailureStage(error);
  if (stage !== undefined) failure.stage = stage;
  process.stdout.write(stableStringify(failure));
  process.exitCode = 2;
}

async function main() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const workflowsRoot = path.resolve(here, '../../../..');
  const repositoryRoot = path.resolve(workflowsRoot, '..');
  const image = selectedImage();
  const dockerEnvironment = buildHostDockerEnvironment();
  const inspected = (await runFile(
    'docker',
    ['image', 'inspect', '--format', '{{.Id}}', image],
    {env: dockerEnvironment},
  ))
    .toString('utf8')
    .trim();
  const imageId = requireImageId(inspected);

  const beforeGuard = await captureHostGuard({repositoryRoot, workflowsRoot});
  const beforeResidue = await dockerResidue();
  if (beforeResidue.containers !== '' || beforeResidue.volumes !== '') throw new Error('residue');

  let result;
  try {
    result = await execFileAsync('docker', buildDockerRunArguments({imageId, workflowsRoot}), {
      encoding: 'utf8',
      env: dockerEnvironment,
      maxBuffer: 16 * 1024 * 1024,
      timeout: 120_000,
      windowsHide: true,
    });
  } finally {
    const afterResidue = await dockerResidue();
    const afterGuard = await captureHostGuard({repositoryRoot, workflowsRoot});
    if (
      afterResidue.containers !== '' ||
      afterResidue.volumes !== '' ||
      !guardsEqual(beforeGuard, afterGuard)
    ) {
      throw new Error('guard changed');
    }
  }

  if (result.stderr !== '') throw new Error('unexpected stderr');
  const parsed = JSON.parse(result.stdout);
  const canonical = stableStringify(parsed);
  if (canonical !== result.stdout) throw new Error('noncanonical output');
  process.stdout.write(canonical);
}

main().catch(fail);
