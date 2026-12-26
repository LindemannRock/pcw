/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

import {inspectComposerCiFullPilotRequest} from '../src/composer-ci-full/pilot.mjs';

function environment() {
  const digest = `sha256:${'a'.repeat(64)}`;
  const revision = 'b'.repeat(40);
  return {
    PCW_COMPOSER_CI_FULL_PILOT: '1',
    PCW_DOCKER_LAUNCHER: '/private/tmp/docker',
    PCW_DOCKER_LAUNCHER_DIGEST: digest,
    PCW_DOCKER_GUEST_MANIFEST: '/private/tmp/guest.json',
    PCW_DOCKER_GUEST_MANIFEST_DIGEST: digest,
    PCW_DOCKER_IMAGE_ID: digest,
    PCW_DOCKER_PLATFORM: 'arm64',
    PCW_DATABASE_IMAGE_ID: digest,
    PCW_DATABASE_PLATFORM: 'amd64',
    PCW_DATABASE_TOOL_DIGEST: digest,
    PCW_PLUGIN_REPOSITORY: '/private/tmp/plugin',
    PCW_PLUGIN_REVISION: revision,
    PCW_VENDOR_PATH: '/private/tmp/vendor',
    PCW_BASE_REPOSITORY: '/private/tmp/base',
    PCW_BASE_REVISION: revision,
    PCW_LOGGING_REPOSITORY: '/private/tmp/logging',
    PCW_LOGGING_REVISION: revision,
  };
}

test('stops without explicit opt-in and every independent path/digest/revision/platform anchor', () => {
  assert.equal(inspectComposerCiFullPilotRequest({}).code, 'composer-ci-full-pilot.opt-in-required');
  const accepted = environment();
  assert.equal(inspectComposerCiFullPilotRequest(accepted), null);
  for (const [field, code] of [
    ['PCW_DATABASE_IMAGE_ID', 'composer-ci-full-pilot.digest-anchor-required'],
    ['PCW_BASE_REVISION', 'composer-ci-full-pilot.revision-anchor-required'],
    ['PCW_DATABASE_PLATFORM', 'composer-ci-full-pilot.platform-anchor-required'],
  ]) {
    const changed = environment(); delete changed[field];
    assert.equal(inspectComposerCiFullPilotRequest(changed).code, code);
  }
});

test('keeps the multi-container profile separate from DDEV and the network-none v2 contract', async () => {
  const source = await readFile(new URL('../src/composer-ci-full/pilot.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bddev\b|act-quality-gates/u);
  assert.match(source, /runner-private-network-plan/u);
  assert.match(source, /internal: true, egress: 'none', publishedPorts: \[\]/u);
  assert.match(source, /crashRecovery: 'not-claimed'/u);
});

test('topology retains the real gate claim and invalidates it only through a disposable Base transition', async () => {
  const source = await readFile(new URL('../src/composer-ci-full/topology.mjs', import.meta.url), 'utf8');
  assert.match(source, /retainValidated/u);
  assert.match(source, /buildCraftQualityGateClaimBundle/u);
  assert.match(source, /status !== 'current'/u);
  assert.match(source, /status !== 'invalidated'/u);
  assert.match(source, /relationship !== 'cross-target'/u);
  assert.match(source, /await rm\(baseClone, \{recursive: true\}\)/u);
  assert.doesNotMatch(source, /\bddev\b|act-quality-gates/u);
});
