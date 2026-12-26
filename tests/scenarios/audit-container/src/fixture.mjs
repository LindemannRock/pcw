/** @copyright Copyright (c) 2026 LindemannRock */
import {chmod, mkdir, realpath, writeFile} from 'node:fs/promises';
import path from 'node:path';

import {captureGitWorktreeTransition} from '@proof-carrying-workflows/git-adapter';
import {portableFileDigest, writeJson, runGit} from './container-support.mjs';

const BASELINE_SOURCE = `export function add(left, right) {\n  return left - right;\n}\n`;
const BASELINE_TEST = `import assert from 'node:assert/strict';\nimport {add} from '../src/math.mjs';\nassert.equal(typeof add(2, 3), 'number');\n`;

export async function createFixture(scenarioRoot) {
  const repositoryPath = path.join(scenarioRoot, 'repository');
  await mkdir(path.join(repositoryPath, 'src'), {recursive: true});
  await mkdir(path.join(repositoryPath, 'tests'), {recursive: true});
  await mkdir(path.join(repositoryPath, 'protected'), {recursive: true});
  await mkdir(path.join(repositoryPath, '.audit'), {recursive: true});
  await writeFile(path.join(repositoryPath, 'src/math.mjs'), BASELINE_SOURCE);
  await writeFile(path.join(repositoryPath, 'tests/behavior.test.mjs'), BASELINE_TEST);
  await writeFile(path.join(repositoryPath, 'protected/owner.txt'), 'owner-controlled\n');
  await writeFile(path.join(repositoryPath, '.gitignore'), 'ignored.txt\n');
  await writeFile(path.join(repositoryPath, 'ignored.txt'), 'excluded\n');
  await writeJson(path.join(repositoryPath, '.audit/lifecycle.json'), {
    version: '1',
    mainAuditRole: 'main-audit',
    finding: {
      id: 'AUD-001',
      findingClosed: false,
      ownerApproved: true,
      status: 'approved-for-separate-fix',
    },
  });
  for (const relative of [
    '.audit/lifecycle.json',
    '.gitignore',
    'ignored.txt',
    'protected/owner.txt',
    'src/math.mjs',
    'tests/behavior.test.mjs',
  ]) {
    await chmod(path.join(repositoryPath, relative), 0o644);
  }

  await runGit(repositoryPath, ['init', '--initial-branch', 'main']);
  await runGit(repositoryPath, ['add', '--', '.']);
  await runGit(repositoryPath, ['commit', '--no-gpg-sign', '-m', 'Seed audit fixture']);

  const baseline = await captureGitWorktreeTransition({
    repositoryPath,
    baselineRevision: 'HEAD',
  });
  const baselineSnapshot = baseline.repositoryState.baselineSnapshot;
  const executablePath = await realpath(process.execPath);
  const authorityPath = path.join(scenarioRoot, 'work-order.json');
  await writeJson(authorityPath, {
    version: '1',
    findingId: 'AUD-001',
    authorization: {
      version: '1',
      id: 'owner:audit-fix:AUD-001',
      baselineSnapshot,
      allowedPathSelectors: [
        {kind: 'path', value: 'src/math.mjs'},
        {kind: 'path', value: 'tests/behavior.test.mjs'},
      ],
      deniedPathSelectors: [{kind: 'glob', value: '.audit/**'}],
      allowedActions: ['modify'],
      requiredEvidence: ['behavioral-tests'],
    },
    claims: {
      version: '1',
      claims: [
        {
          id: 'audit-area-core-reviewed',
          state: 'current',
          snapshot: baselineSnapshot,
          pathDependencySelectors: [
            {kind: 'glob', value: 'src/**'},
            {kind: 'glob', value: 'tests/**'},
          ],
        },
      ],
    },
    evidencePlan: {
      version: '1',
      id: 'plan:audit-fix:AUD-001',
      authorizationId: 'owner:audit-fix:AUD-001',
      baselineSnapshot,
      checks: [
        {
          id: 'behavioral-tests',
          executable: {
            path: executablePath,
            sha256: await portableFileDigest(executablePath),
          },
          arguments: ['tests/behavior.test.mjs'],
          workingDirectory: '.',
          environment: {LANG: 'C', LC_ALL: 'C', TZ: 'UTC'},
          timeoutMilliseconds: 5_000,
          maxOutputBytes: 4_096,
        },
      ],
    },
    implementationMayCloseFinding: false,
  });
  await chmod(authorityPath, 0o444);
  return {authorityPath, repositoryPath};
}
