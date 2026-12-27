/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {buildStandaloneArchive} from '../scripts/build.mjs';

test('an installed agent can resume private work without transferring permission or passing checks to another tree', async t => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'pcw-work-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const client = join(root, 'client');
  const target = join(root, 'project');
  const local = join(root, 'private');
  const env = {...process.env, PCW_LOCAL_DIR: local, npm_config_cache: join(root, 'cache')};
  await mkdir(client);
  await mkdir(target);
  function run(cwd, cmd, args, input, code = 0) {
    const result = spawnSync(cmd, args, {cwd, env, input, encoding: 'utf8', timeout: 30000});
    assert.equal(result.status, code, result.stderr + result.stdout);
    return result.stdout;
  }
  const {filename} = await buildStandaloneArchive({outputDirectory: client});
  await writeFile(join(client, 'package.json'), '{"private":true}');
  run(client, 'npm', ['install', '--offline', '--ignore-scripts', '--save-dev', '--save-exact', './' + filename]);
  const bin = join(client, 'node_modules/.bin/pcw');
  run(client, bin, ['installation', 'init', '--project', '.', '--profile', 'generic-repository']);
  run(target, 'git', ['init', '-q']);
  run(target, 'git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'fixture']);
  const call = (args, input, code, dir = target) =>
    JSON.parse(run(client, bin, [...args, '--target', dir, '--json'], input, code));
  const status = (code = 0) => call(['status'], undefined, code).result;
  const save = (data, code = 0) => call(['work', 'save', 'task'], JSON.stringify(data), code);
  const show = () => call(['work', 'show', 'task']).result;
  const clean = status().checkout.snapshot;
  const path = join(target, 'feature.txt');
  await writeFile(path, 'one');
  const snapshot = status().checkout.snapshot;
  assert.notEqual(clean, snapshot);
  const intent = {request: 'private request', source: 'ticket 42', limits: 'No commit or independent sign-off.'};
  const first = {snapshot, intent, progress: 'Implemented locally', next: 'Check integration',
    checks: [{name: 'unit', result: 'passed', detail: 'private report'}, {name: 'integration', result: 'pending', detail: 'offline'}]};
  assert.equal(save({...first, snapshot: clean}, 1).error.code, 'work.checkout-changed');
  assert.equal(save({...first, approved: true}, 2).error.code, 'work.input');
  assert.equal(call(['work', 'save', 'task'], '{"intent":null,' + JSON.stringify(first).slice(1), 2).error.code, 'work.input');
  const {checkpoint} = save(first).result;
  assert.equal(save(first, 1).error.code, 'work.conflict');
  assert.deepEqual(show().intent, intent);
  assert.equal(show().comparison, 'matched');
  assert.equal(show().checkpoint, checkpoint);
  assert.deepEqual(status().work.tasks[0].reported, ['passed', 'pending']);
  assert.doesNotMatch(JSON.stringify(status()), /private request|private report|ticket 42/u);
  assert.equal(status().requests.length, 0);
  assert.equal(call(['doctor']).result.work, undefined);
  await writeFile(path, 'two');
  assert.equal(status().work.tasks[0].comparison, 'changed');
  const next = {snapshot: status().checkout.snapshot, checkpoint, progress: 'Rechecked', next: 'Investigate',
    checks: [{name: 'integration', result: 'failed', detail: 'Unexpected response'}]};
  assert.equal(save({...next, intent}, 2).error.code, 'work.input');
  assert.equal(save(next).result.revision, 1);
  assert.equal(save(next, 1).error.code, 'work.conflict');
  assert.deepEqual(show().history.map(row => row.comparison), ['changed', 'matched']);
  assert.deepEqual(show().intent, intent);
  assert.deepEqual(status().work.tasks[0].reported, ['failed']);
  const clone = join(root, 'clone');
  run(root, 'git', ['clone', '-q', '--no-local', target, clone]);
  assert.equal(call(['status'], undefined, 0, clone).result.work, undefined);
  assert.deepEqual((await readdir(target)).sort(), ['.git', 'feature.txt']);
  const directory = join(local, (await readdir(local)).find(name => name.endsWith('.work')));
  const temp = join(directory, '.pcw-interrupted.tmp');
  await writeFile(temp, 'partial');
  assert.equal(status(1).work.status, 'hold');
  await rm(temp);
  assert.equal(show().revision, 1);
  const latest = join(directory, 'task.00000001.json');
  const bytes = await readFile(latest, 'utf8');
  await writeFile(latest, bytes.replace('failed', 'passed'));
  assert.equal(status(1).work.status, 'hold');
  await writeFile(latest, bytes);
  const original = join(directory, 'task.00000000.json');
  await writeFile(original, (await readFile(original, 'utf8')).replace('No commit', 'Commit'));
  assert.equal(status(1).work.status, 'hold');
  assert.equal(call(['work', 'show', 'task'], undefined, 1).error.code, 'work.unconfirmed-check-history');
});
