/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdir, mkdtemp, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';

import {
  computeExternalRuntimeAuthorityDigest,
  computeExternalRuntimePlanDigest,
  createSentinel,
  deriveExternalRuntimeAuthority,
} from '@proof-carrying-workflows/external-runtime';
import {runExternalRuntime} from '@proof-carrying-workflows/external-runtime/supervisor';
import {verifyExternalRuntimeEvidenceEnvelope} from '@proof-carrying-workflows/external-runtime/verification';
import {inspectExecutable} from '@proof-carrying-workflows/evidence/inspection';
import {runGitEvidence} from '@proof-carrying-workflows/evidence';
import {captureGitWorktreeTransition} from '@proof-carrying-workflows/git-adapter';

import {createFakeRuntimeFixture, FakeEngineAdapter} from '../src/index.mjs';

const execFileAsync = promisify(execFile);

async function withRoot(callback) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-external-runtime-validation.')));
  try { return await callback(root); } finally { await rm(root, {recursive: true, force: true}); }
}

function rebindFixture(fixture) {
  fixture.expectedPlanDigest = computeExternalRuntimePlanDigest(fixture.plan);
  fixture.authority = deriveExternalRuntimeAuthority(fixture.plan, {
    id: fixture.runtimeTrustPolicy.id,
    generation: fixture.runtimeTrustPolicy.generation,
    digest: fixture.expectedRuntimeTrustPolicyDigest,
  });
  fixture.expectedAuthorityDigest = computeExternalRuntimeAuthorityDigest(fixture.authority);
  return fixture;
}

function verificationOptions(fixture) {
  return {
    authority: fixture.authority,
    expectedAuthorityDigest: fixture.expectedAuthorityDigest,
    expectedPlanDigest: fixture.expectedPlanDigest,
    runtimeTrustPolicy: fixture.runtimeTrustPolicy,
    expectedRuntimeTrustPolicyDigest: fixture.expectedRuntimeTrustPolicyDigest,
    plan: fixture.plan,
  };
}

test('summary adapter path derives all v2 results from a genuine runGitEvidence artifact and rejects mixed shapes', async () => withRoot(async (root) => {
  const repositoryPath = join(root, 'candidate');
  await mkdir(repositoryPath);
  await writeFile(join(repositoryPath, 'candidate.txt'), 'committed\n');
  await execFileAsync('git', ['init', '--quiet'], {cwd: repositoryPath});
  await execFileAsync('git', ['config', 'user.email', 'pcw@example.invalid'], {cwd: repositoryPath});
  await execFileAsync('git', ['config', 'user.name', 'PCW Validation'], {cwd: repositoryPath});
  await execFileAsync('git', ['add', 'candidate.txt'], {cwd: repositoryPath});
  await execFileAsync('git', ['commit', '--quiet', '-m', 'fixture'], {cwd: repositoryPath});
  const capture = await captureGitWorktreeTransition({repositoryPath, baselineRevision: 'HEAD'});
  const executable = await inspectExecutable(process.execPath);
  const checkPath = join(root, 'check.mjs');
  await writeFile(checkPath, "process.stdout.write('real-v1-output\\n');\n");
  const fixture = createFakeRuntimeFixture(join(root, 'run'), {challenge: 'challenge:real-v1-summary-0001'});
  fixture.plan.candidate = {
    baselineSnapshot: capture.repositoryState.baselineSnapshot,
    resultSnapshot: capture.repositoryState.resultSnapshot,
  };
  fixture.plan.inputs[0].sourcePath = repositoryPath;
  fixture.plan.mounts[0].sourcePath = repositoryPath;
  rebindFixture(fixture);

  class GenuineSummaryAdapter extends FakeEngineAdapter {
    constructor({mixed = false} = {}) { super(); this.mixed = mixed; }
    async execute({authority}) {
      const evidenceArtifact = await runGitEvidence({
        repositoryPath,
        baselineRevision: 'HEAD',
        plan: {
          version: '1', id: authority.id, authorizationId: `authorization:${authority.id}`,
          baselineSnapshot: authority.candidate.baselineSnapshot,
          checks: [{id: authority.orderedChecks[0].id, executable: {path: process.execPath, sha256: executable.sha256}, arguments: [checkPath], workingDirectory: '.', environment: {}, timeoutMilliseconds: 5_000, maxOutputBytes: 10_000}],
        },
      });
      const result = {evidenceArtifact, runtime: authority.runtime, sentinels: [createSentinel(authority.orderedChecks[0], authority.challenge, evidenceArtifact.checks[0].exitCode)]};
      if (this.mixed) result.candidate = authority.candidate;
      return result;
    }
  }

  fixture.adapter = new GenuineSummaryAdapter();
  const completed = await runExternalRuntime({...fixture, signal: null});
  assert.equal(completed.status, 'completed');
  assert.equal(completed.envelope.observation.checks[0].stdout.byteCount, 15);
  assert.deepEqual(completed.envelope.observation.checks[0].stdout, completed.envelope.evidenceArtifact.checks[0].stdout);
  assert.equal(verifyExternalRuntimeEvidenceEnvelope(completed.envelope, verificationOptions(fixture)).valid, true);

  const mixed = createFakeRuntimeFixture(join(root, 'mixed'), {challenge: 'challenge:real-v1-summary-0002'});
  mixed.plan.candidate = fixture.plan.candidate;
  mixed.plan.inputs[0].sourcePath = repositoryPath;
  mixed.plan.mounts[0].sourcePath = repositoryPath;
  rebindFixture(mixed);
  mixed.adapter = new GenuineSummaryAdapter({mixed: true});
  const rejected = await runExternalRuntime({...mixed, signal: null});
  assert.equal(rejected.status, 'runner-failure');
  assert.equal(rejected.envelope, undefined);
}));
