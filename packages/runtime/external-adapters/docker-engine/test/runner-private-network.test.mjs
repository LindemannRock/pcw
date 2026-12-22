/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildRunnerPrivateNetworkApplicationCreateArguments,
  buildRunnerPrivateNetworkDatabaseCreateArguments,
  runnerPrivateNetworkDockerNames,
} from '../src/runner-private-network.mjs';

const sha = (character) => `sha256:${character.repeat(64)}`;

function plan() {
  return {
    challenge: 'challenge:docker-cluster-contract-0001',
    applicationTemplate: {
      platform: {os: 'linux', architecture: 'arm64'}, image: {contentId: sha('a')},
      checks: [{executable: {path: '/usr/local/bin/composer', invocation: {mode: 'interpreter', interpreter: {path: '/usr/bin/php'}}}, arguments: ['--no-cache', 'ci:full'], environment: {LANG: 'C'}}],
      mounts: [{kind: 'candidate', sourcePath: '/private/tmp/candidate', targetPath: '/workspace/plugin'}],
      resources: {memoryBytes: 1073741824, cpuMillis: 2000, pids: 256},
    },
    database: {platform: {os: 'linux', architecture: 'amd64'}, image: {contentId: sha('b')}, resources: {memoryBytes: 1073741824, pids: 256}},
  };
}

test('maps the profile to one internal network with hardened application and database containers', () => {
  const value = plan(); const names = runnerPrivateNetworkDockerNames(value.challenge);
  const app = buildRunnerPrivateNetworkApplicationCreateArguments(value, names, 501, 20);
  const database = buildRunnerPrivateNetworkDatabaseCreateArguments(value, names, {user: '999:999', uid: 999, gid: 999, dataBytes: 1073741824, environment: {MYSQL_ROOT_PASSWORD: 'root'}});
  for (const args of [app, database]) {
    assert.deepEqual(args.slice(0, 4), ['container', 'create', '--name', args[3]]);
    assert.ok(args.includes('--read-only'));
    assert.ok(args.includes('--cap-drop'));
    assert.ok(args.includes('no-new-privileges'));
    assert.equal(args.includes('--publish'), false);
    assert.equal(args[args.indexOf('--network') + 1], names.network);
  }
  assert.equal(app[app.indexOf('--user') + 1], '501:20');
  assert.equal(database[database.indexOf('--network-alias') + 1], 'db');
  assert.equal(database.filter((value) => value === '--tmpfs').length, 4);
  assert.equal(names.network, runnerPrivateNetworkDockerNames(value.challenge).network);
});
