/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';
import {buildStandaloneArchive} from '../scripts/build.mjs';

const exec = promisify(execFile);

test('installed discovery flags manifest gaps without following package locations or editing scope', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-discover-')));
  t.after(() => rm(root, {recursive: true, force: true}));
  const install = join(root, 'install');
  const target = join(root, 'target');
  const lib = join(root, 'shared');
  const duplicate = join(root, 'duplicate');
  for (const dir of [install, target, lib, duplicate]) await mkdir(dir);
  const save = (dir, file, value) => writeFile(join(dir, file), JSON.stringify(value));
  await save(install, 'package.json', {private: true});
  const archive = await buildStandaloneArchive({outputDirectory: root});
  await exec('npm', ['install', '--offline', '--ignore-scripts', archive.archivePath], {
    cwd: install, env: {...process.env, npm_config_cache: join(root, 'cache')},
  });
  const pcw = join(install, 'node_modules/.bin/pcw');
  const command = (...args) => exec(pcw, ['discover', '--target', target, ...args], {cwd: install});
  const hints = async (...args) => {
    const {stdout, stderr} = await command(...args, '--json');
    assert.equal(stderr, '');
    assert.ok(!stdout.includes(root) && !stdout.includes('hidden-value'));
    return JSON.parse(stdout).result;
  };
  const rejected = code => e => e.code === 2 && e.stderr === '' && JSON.parse(e.stdout).error.code === code;
  await assert.rejects(hints(), rejected('discover.no-manifest'));
  await save(target, 'package.json', {dependencies: {'@example/shared': 'file:../hidden-value'},
    devDependencies: {tool: 'latest'}, optionalDependencies: {addon: '*'}, peerDependencies: {peer: '*'}});
  await save(target, 'composer.json', {require: {'example/shared': '^1', php: '^8'}, 'require-dev': {'example/test': '*'}});
  await save(lib, 'package.json', {name: '@example/shared'});
  await save(lib, 'composer.json', {name: 'example/shared'});
  await save(duplicate, 'package.json', {name: '@example/shared'});
  const candidate = ['--candidate', 'base=' + lib];
  assert.equal((await hints()).hints.length, 7);
  assert.equal((await hints(...candidate)).hints.filter(row => row.finding === 'candidate').length, 2);
  const scope = join(root, 'scope.json');
  const subject = {targetId: 'app', sourceSnapshot: 'snapshot:a', selectors: [{kind: 'path', value: 'package.json'}]};
  const input = {targetId: 'app', dependencies: [subject]};
  await writeFile(scope, JSON.stringify(input));
  const args = [...candidate, '--scope', scope];
  const report = await hints(...args);
  assert.deepEqual(report.inputs.map(row => row.selected), [true, false]);
  assert.equal(report.hints.filter(row => row.finding === 'possible-omission').length, 2);
  assert.match((await command(...args)).stdout, /composer.json: outside subject selectors/);
  assert.equal(await readFile(scope, 'utf8'), JSON.stringify(input));
  assert.deepEqual((await readdir(target)).sort(), ['composer.json', 'package.json']);
  input.dependencies.push({...subject, targetId: 'base'});
  await writeFile(scope, JSON.stringify(input));
  assert.equal((await hints(...args)).hints.filter(row => row.finding === 'declared-target').length, 2);
  const ambiguous = await hints(...args, '--candidate', 'other=' + duplicate);
  assert.deepEqual(ambiguous.hints.filter(row => row.finding === 'ambiguous').map(row => row.matches), [['base', 'other']]);
  await assert.rejects(hints(...args, ...candidate), rejected('discover.usage'));
  await writeFile(join(target, 'package.json'), '{"dependencies":{"a":"1","a":"2"}}');
  await assert.rejects(hints(), rejected('discover.invalid-json'));
  await writeFile(join(target, 'package.json'), String.raw`{"dependencies":{"a":"1","\u0061":"2"}}`);
  await assert.rejects(hints(), rejected('discover.invalid-json'));
  await writeFile(join(target, 'package.json'), String.raw`{"data":[{"b":1.0,"2":"foo\":bar"}],"dependencies":{"a":"*"}}`);
  assert.equal((await hints()).hints[0].name, 'a');
  await rm(join(target, 'package.json'));
  await symlink(join(lib, 'package.json'), join(target, 'package.json'));
  await assert.rejects(hints(), rejected('discover.unsafe-file'));
});
