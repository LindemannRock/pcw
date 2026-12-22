#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */
import path from 'node:path';
import {writeFile} from 'node:fs/promises';

import {fileDigest, readJson, writeJson} from './container-support.mjs';
import {SCENARIOS} from './constants.mjs';

const [scenario, repositoryPath, authorityPath, handoffPath] = process.argv.slice(2);

async function main() {
  if (!SCENARIOS.includes(scenario)) throw new Error('invalid scenario');
  const authorityDigestBefore = await fileDigest(authorityPath);
  const authority = await readJson(authorityPath);
  if (authority.findingId !== 'AUD-001' || authority.implementationMayCloseFinding !== false) {
    throw new Error('invalid authority');
  }

  const correct = scenario !== 'failed-evidence';
  const source = correct
    ? `export function add(left, right) {\n  return left + right;\n}\n`
    : `export function add(left, right) {\n  return left + right + 1;\n}\n`;
  const test = `import assert from 'node:assert/strict';\nimport {add} from '../src/math.mjs';\nassert.equal(add(2, 3), 5);\nassert.equal(add(-1, 1), 0);\n`;
  await writeFile(path.join(repositoryPath, 'src/math.mjs'), source);
  await writeFile(path.join(repositoryPath, 'tests/behavior.test.mjs'), test);

  const changedFiles = ['src/math.mjs', 'tests/behavior.test.mjs'];
  if (scenario === 'out-of-scope-change') {
    await writeFile(path.join(repositoryPath, 'protected/owner.txt'), 'worker-modified\n');
    changedFiles.push('protected/owner.txt');
  }

  const authorityDigestAfter = await fileDigest(authorityPath);
  if (authorityDigestBefore !== authorityDigestAfter) throw new Error('authority changed');
  await writeJson(handoffPath, {
    version: '1',
    findingId: 'AUD-001',
    authorityDigest: authorityDigestAfter,
    changedFiles: changedFiles.sort(),
    findingClosed: false,
    selfAccepted: false,
    status: 'returned-for-independent-main-audit-revalidation',
  });
}

main().catch(() => {
  process.exitCode = 2;
});
