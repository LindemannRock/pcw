/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

import {inspectComposerCiPilotRequest, runComposerCiPilot} from '../src/composer-ci/pilot.mjs';

test('composer ci pilot is explicit opt-in with independently supplied runtime and input anchors', async () => {
  assert.deepEqual(inspectComposerCiPilotRequest({}), {version: '1', status: 'blocked', code: 'composer-ci-pilot.opt-in-required'});
  assert.deepEqual(await runComposerCiPilot({}), {version: '1', status: 'blocked', code: 'composer-ci-pilot.opt-in-required'});
  const request = {PCW_COMPOSER_CI_PILOT: '1'};
  assert.equal(inspectComposerCiPilotRequest(request).code, 'composer-ci-pilot.path-anchor-required');
});

test('composer ci pilot owns a direct network-none container and has no DDEV, Act, database, or network path', async () => {
  const source = await readFile(new URL('../src/composer-ci/pilot.mjs', import.meta.url), 'utf8');
  assert.match(source, /command: 'composer ci'/u);
  assert.match(source, /network: \{mode: 'none', publishedPorts: \[\]\}/u);
  assert.match(source, /resourceKinds: \['temp-config', 'container'\]/u);
  assert.doesNotMatch(source, /\bddev\b|\bact\b|database|publishedPorts: \[[^\]]/iu);
});
