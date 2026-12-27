/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

import {
  readAndVerifyAuthorityBoundary,
  requireAuthorityDigestBoundary,
} from '../src/authority-boundary.mjs';
import {sha256} from '../src/container-support.mjs';
import {buildDockerRunArguments, requireImageId, selectedImage} from '../src/docker-command.mjs';
import {SCENARIOS} from '../src/constants.mjs';
import {buildHostDockerEnvironment, buildHostGitEnvironment, captureHostGuard, runFile} from '../src/host-guards.mjs';

const imageId = `sha256:${'a'.repeat(64)}`;

test('scenario set is explicit and stable', () => {
  assert.deepEqual(SCENARIOS, [
    'authorized-fix',
    'failed-evidence',
    'out-of-scope-change',
    'stale-evidence',
  ]);
});

test('coordinator-owned authority digest rejects a matching forged authority and handoff', () => {
  const original = 'a'.repeat(64);
  const forged = 'b'.repeat(64);
  assert.doesNotThrow(() => requireAuthorityDigestBoundary({
    expectedAuthorityDigest: original,
    currentAuthorityDigest: original,
    handoffAuthorityDigest: original,
  }));
  assert.throws(() => requireAuthorityDigestBoundary({
    expectedAuthorityDigest: original,
    currentAuthorityDigest: forged,
    handoffAuthorityDigest: forged,
  }));
});

test('file boundary rejects a rewritten authority paired with its forged digest', async () => {
  const temporaryRoot = await mkdtemp(join(tmpdir(), 'pcw-authority-boundary.'));
  const authorityPath = join(temporaryRoot, 'work-order.json');
  const handoffPath = join(temporaryRoot, 'handoff.json');
  try {
    const originalAuthority = JSON.stringify({findingId: 'AUD-001', ownerApproved: true});
    const forgedAuthority = JSON.stringify({findingId: 'AUD-999', ownerApproved: true});
    await writeFile(authorityPath, originalAuthority);
    const expectedAuthorityDigest = sha256(originalAuthority);
    await writeFile(authorityPath, forgedAuthority);
    await writeFile(handoffPath, JSON.stringify({authorityDigest: sha256(forgedAuthority)}));

    await assert.rejects(readAndVerifyAuthorityBoundary({
      authorityPath,
      expectedAuthorityDigest,
      handoffPath,
    }));
  } finally {
    await rm(temporaryRoot, {recursive: true, force: true});
  }
});

test('image selection accepts a safe explicit reference and rejects option-like values', () => {
  assert.equal(selectedImage({}), 'node:24-bookworm');
  assert.equal(selectedImage({PCW_AUDIT_SMOKE_IMAGE: 'local/node@sha256:abc'}), 'local/node@sha256:abc');
  assert.throws(() => selectedImage({PCW_AUDIT_SMOKE_IMAGE: '--privileged'}));
  assert.throws(() => selectedImage({PCW_AUDIT_SMOKE_IMAGE: 'node image'}));
  assert.equal(requireImageId(imageId), imageId);
  assert.throws(() => requireImageId('node:24-bookworm'));
});

test('Docker argv fixes the isolation boundary without a shell or writable bind mount', () => {
  const args = buildDockerRunArguments({imageId, workflowsRoot: '/host/workflows'});
  assert.equal(args[0], 'run');
  assert.ok(args.includes('--rm'));
  assert.ok(args.includes('none'));
  assert.ok(args.includes('--read-only'));
  assert.ok(args.includes('ALL'));
  assert.ok(args.includes('no-new-privileges'));
  assert.ok(args.includes('linux/amd64'));
  assert.ok(args.includes('65534:65534'));
  assert.ok(args.includes('type=bind,source=/host/workflows,target=/opt/workflows,readonly'));
  assert.equal(args.at(-2), 'node');
  assert.equal(args.at(-1), '/opt/workflows/tests/scenarios/audit-container/src/container-main.mjs');
  assert.equal(args.includes('sh'), false);
  assert.equal(args.includes('bash'), false);
  assert.equal(args.includes('--privileged'), false);
  assert.throws(() =>
    buildDockerRunArguments({imageId, workflowsRoot: '/host/work,flows'}),
  );
});

test('host child environments retain only explicit safe variables', () => {
  const poisoned = {
    PATH: '/safe/bin',
    SECRET_TOKEN: 'secret',
    DOCKER_HOST: 'tcp://attacker.invalid',
    Docker_Context: 'poisoned',
    DOCKER_CONFIG: '/poisoned',
    GIT_DIR: '/poisoned',
    git_work_tree: '/poisoned',
  };
  assert.deepEqual(buildHostDockerEnvironment(poisoned), {
    LANG: 'C',
    LC_ALL: 'C',
    PATH: '/safe/bin',
    TZ: 'UTC',
  });
  assert.deepEqual(buildHostGitEnvironment(poisoned), {
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_PAGER: 'cat',
    GIT_TERMINAL_PROMPT: '0',
    LANG: 'C',
    LC_ALL: 'C',
    PATH: '/safe/bin',
    TZ: 'UTC',
  });
});

test('validation uses verified runner records and contains no manual check bridge', async () => {
  const source = await readFile(new URL('../src/validation-phase.mjs', import.meta.url), 'utf8');
  assert.ok(source.includes('runGitEvidence('));
  assert.ok(source.includes('verifyEvidenceRunArtifact('));
  assert.ok(source.includes('evidenceRecordsFromArtifact('));
  assert.ok(source.includes('composeGitEvaluation('));
  assert.equal(source.includes('execFile'), false);
  assert.equal(source.includes('manualEvidenceBridge'), false);
});

test('host guard checks the standalone checkout and detects documentation changes', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'pcw-guard-'));
  context.after(() => rm(root, {recursive: true, force: true}));
  const git = (...args) => runFile('git', args, {cwd: root, env: buildHostGitEnvironment()});
  await git('init', '-q');
  await writeFile(join(root, 'README.md'), 'PCW');
  for (const directory of ['docs', 'tests/scenarios/audit-container/src', 'packages/core/kernel',
    'packages/runtime/git-adapter', 'packages/runtime/composition', 'packages/runtime/evidence']) {
    await mkdir(join(root, directory), {recursive: true});
    await writeFile(join(root, directory, 'fixture.md'), directory);
  }
  await git('add', '.');
  await git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
  const before = await captureHostGuard(root);
  assert.equal(before.statusBase64, '');
  assert.ok(before.protectedWorkflowState.fileDigests.some(({path}) => path === 'packages/runtime/evidence/fixture.md'));
  await writeFile(join(root, 'docs/fixture.md'), 'changed');
  const after = await captureHostGuard(root);
  assert.equal(after.head, before.head);
  assert.equal(after.indexDigest, before.indexDigest);
  assert.notEqual(after.statusBase64, before.statusBase64);
  assert.notEqual(after.protectedWorkflowState.aggregateDigest, before.protectedWorkflowState.aggregateDigest);
});
