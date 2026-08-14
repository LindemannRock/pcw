import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

import {PCW_STANDALONE_DISTRIBUTION} from '../src/index.mjs';
import {buildStandaloneArchive} from '../scripts/build.mjs';

const execFileAsync = promisify(execFile);
const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('declares one bounded standalone command surface and bundled runtime owner', async () => {
  const manifest = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
  assert.deepEqual(PCW_STANDALONE_DISTRIBUTION, {format: 'proof-carrying-workflows.standalone-distribution', version: '1', command: 'pcw', commandSurface: 'orchestrator-v1'});
  assert.deepEqual(manifest.bin, {pcw: './src/cli.mjs'});
  assert.equal(Object.hasOwn(manifest, 'bundledDependencies'), false);
  assert.deepEqual(manifest.dependencies, {'@proof-carrying-workflows/orchestrator': '0.1.0'});
});

test('delegates profile validation through the same orchestrator CLI API', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-standalone-cli.')));
  try {
    const profile = join(root, 'profile.json');
    await writeFile(profile, JSON.stringify({format: 'proof-carrying-workflows.profile', version: '1', id: 'standalone-fixture', displayName: 'Standalone fixture', workflows: [{id: 'review', displayName: 'Review'}]}));
    const result = await execFileAsync(process.execPath, [join(packageRoot, 'src/cli.mjs'), 'profile', 'validate', '--profile', profile, '--json'], {encoding: 'utf8'});
    assert.equal(result.stderr, '');
    assert.equal(JSON.parse(result.stdout).result.id, 'standalone-fixture');
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('builds one archive that installs and runs in an empty offline consumer', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-standalone-archive.')));
  try {
    const output = join(root, 'output');
    const consumer = join(root, 'consumer');
    const cache = join(root, 'cache');
    await writeFile(join(root, 'profile.json'), JSON.stringify({format: 'proof-carrying-workflows.profile', version: '1', id: 'archive-fixture', displayName: 'Archive fixture', workflows: [{id: 'review', displayName: 'Review'}]}));
    const archive = await buildStandaloneArchive({outputDirectory: output});
    assert.deepEqual(archive.bundled, ['@proof-carrying-workflows/git-adapter', '@proof-carrying-workflows/kernel', '@proof-carrying-workflows/orchestrator']);
    await execFileAsync('npm', ['install', '--offline', '--ignore-scripts', '--prefix', consumer, archive.archivePath], {encoding: 'utf8', env: {...process.env, npm_config_cache: cache, npm_config_update_notifier: 'false'}});
    const result = await execFileAsync(join(consumer, 'node_modules', '.bin', 'pcw'), ['profile', 'validate', '--profile', join(root, 'profile.json'), '--json'], {encoding: 'utf8'});
    assert.equal(result.stderr, '');
    assert.equal(JSON.parse(result.stdout).result.id, 'archive-fixture');
    assert.equal(JSON.parse(await readFile(join(consumer, 'node_modules', '@proof-carrying-workflows', 'cli', 'package.json'), 'utf8')).name, '@proof-carrying-workflows/cli');
  } finally { await rm(root, {recursive: true, force: true}); }
});
