#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import path from 'node:path';

import {stableStringify} from '@proof-carrying-workflows/kernel';
import {buildHostDockerEnvironment} from './host-guards.mjs';

const execFileAsync = promisify(execFile);

async function capture() {
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run-container.mjs');
  const environment = buildHostDockerEnvironment();
  if (process.env.PCW_AUDIT_SMOKE_IMAGE !== undefined) {
    environment.PCW_AUDIT_SMOKE_IMAGE = process.env.PCW_AUDIT_SMOKE_IMAGE;
  }
  const result = await execFileAsync(process.execPath, [script], {
    encoding: 'buffer',
    env: environment,
    maxBuffer: 16 * 1024 * 1024,
    timeout: 120_000,
    windowsHide: true,
  });
  if (result.stderr.length !== 0) throw new Error('unexpected stderr');
  return result.stdout;
}

async function main() {
  const first = await capture();
  const second = await capture();
  if (!first.equals(second)) throw new Error('nondeterministic output');
  process.stdout.write(stableStringify({
    byteLength: first.length,
    digest: `sha256:${createHash('sha256').update(first).digest('hex')}`,
    identical: true,
    version: '1',
  }));
}

main().catch(() => {
  process.stdout.write(stableStringify({
    code: 'audit-container-smoke.determinism-failed',
    message: 'The repeated isolated audit smoke runs differed or failed.',
    version: '1',
  }));
  process.exitCode = 2;
});
