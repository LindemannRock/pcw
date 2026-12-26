/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

import {mkdtemp, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspectDockerPilotRequest, inspectPilotCleanupState, runOptInDockerPilot, validatePilotScenarioOutcomes} from '../src/docker-pilot/pilot.mjs';

test('real Docker pilot is explicit opt-in and stops before filesystem or process work', async () => {
  assert.deepEqual(inspectDockerPilotRequest({}), {version: '1', status: 'blocked', code: 'docker-pilot.opt-in-required'});
  assert.deepEqual(await runOptInDockerPilot({}), {version: '1', status: 'blocked', code: 'docker-pilot.opt-in-required'});
});

test('real Docker pilot requires independent launcher, image, guest-tool, and platform anchors', () => {
  const base = {PCW_DOCKER_PILOT: '1'};
  assert.equal(inspectDockerPilotRequest(base).code, 'docker-pilot.launcher-anchor-required');
  base.PCW_DOCKER_LAUNCHER = '/usr/local/bin/docker';
  assert.equal(inspectDockerPilotRequest(base).code, 'docker-pilot.launcher-digest-anchor-required');
  base.PCW_DOCKER_LAUNCHER_DIGEST = `sha256:${'b'.repeat(64)}`;
  assert.equal(inspectDockerPilotRequest(base).code, 'docker-pilot.immutable-image-anchor-required');
  base.PCW_DOCKER_IMAGE_ID = `sha256:${'a'.repeat(64)}`;
  assert.equal(inspectDockerPilotRequest(base).code, 'docker-pilot.guest-tool-anchor-required');
  base.PCW_DOCKER_GUEST_MANIFEST = '/private/tmp/guest-tools.json';
  assert.equal(inspectDockerPilotRequest(base).code, 'docker-pilot.guest-tool-digest-anchor-required');
  base.PCW_DOCKER_GUEST_MANIFEST_DIGEST = `sha256:${'c'.repeat(64)}`;
  assert.equal(inspectDockerPilotRequest(base).code, 'docker-pilot.platform-anchor-required');
});

test('pilot capability source has no DDEV, Act, Composer, PHP, network, build, or image acquisition path', async () => {
  const source = (await readFile(new URL('../src/docker-pilot/pilot.mjs', import.meta.url), 'utf8')).toLowerCase();
  for (const forbidden of ['ddev', 'composer', 'php ', 'docker pull', 'docker build', 'docker tag', 'docker load', 'tcp://', 'https://']) assert.equal(source.includes(forbidden), false);
});

test('pilot completion requires exact pass, ordinary-fail, and timeout runner-failure outcomes', () => {
  const expected = [{name: 'pass', status: 'completed', classification: 'pass', code: null}, {name: 'fail', status: 'completed', classification: 'fail', code: null}, {name: 'timeout', status: 'runner-failure', classification: null, code: 'external-runtime.timeout'}];
  assert.deepEqual(validatePilotScenarioOutcomes(expected), expected);
  for (const mutate of [
    (value) => { value[0].classification = 'fail'; },
    (value) => { value[1].status = 'runner-failure'; },
    (value) => { value[2].code = 'external-runtime.runner-failed'; },
  ]) { const changed = structuredClone(expected); mutate(changed); assert.throws(() => validatePilotScenarioOutcomes(changed)); }
});

test('pilot root deletion requires a fresh zero-owned-container inventory for every started challenge', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pcw-pilot-cleanup.')); const configRoot = join(root, 'config'); await mkdir(configRoot);
  try {
    const challenge = 'challenge:pilot-cleanup-0001';
    const empty = {inventory: async (request) => { assert.deepEqual(request, {challenge, ownershipLabel: `pcw-external-runtime:${challenge}`}); return []; }};
    assert.equal(await inspectPilotCleanupState(root, configRoot, [{adapter: empty, challenge}]), true);
    assert.equal(await inspectPilotCleanupState(root, configRoot, [{adapter: {inventory: async () => [{id: 'owned'}]}, challenge}]), false);
    assert.equal(await inspectPilotCleanupState(root, configRoot, [{adapter: {inventory: async () => { throw new Error('engine unavailable'); }}, challenge}]), false);
  } finally { await rm(root, {recursive: true, force: true}); }
});
