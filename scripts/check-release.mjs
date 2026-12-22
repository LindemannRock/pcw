import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {copyFile, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {buildStandaloneArchive} from '../packages/product/cli/scripts/build.mjs';

const json = async path => JSON.parse(await readFile(path, 'utf8'));
const {version} = await json('package.json');
const lock = await json('package-lock.json');
assert.equal(lock.version, version);
assert.equal(lock.packages[''].version, version);
const [tag, output] = process.argv.slice(2);
const released = (await json('.release-please-manifest.json'))['.'];
if (released === '0.0.0') {
  assert.equal(version, '0.1.0', 'Only the initial development package may use the unreleased manifest');
  assert.ok(!tag && !output, 'An unreleased manifest cannot produce release assets');
} else {
  assert.equal(released, version);
}
if (tag) assert.equal(tag, 'v' + version);
const root = await mkdtemp(join(tmpdir(), 'pcw-release-'));
try {
  const archive = await buildStandaloneArchive({outputDirectory: resolve(root)});
  assert.equal(archive.version, version);
  assert.equal(archive.name, '@lindemannrock/pcw');
  assert.equal(archive.filename, 'lindemannrock-pcw-' + version + '.tgz');
  const run = (cmd, args) => execFileSync(cmd, args, {
    cwd: root, encoding: 'utf8',
    env: {...process.env, npm_config_cache: join(root,'cache'), npm_config_offline:'true', npm_config_update_notifier:'false'},
  });
  await writeFile(join(root, 'package.json'), '{"name":"release-smoke","private":true}');
  run('npm', ['install','--save-dev','--save-exact','--offline','--ignore-scripts','./' + archive.filename]);
  const pkg = await json(join(root, 'node_modules/@lindemannrock/pcw/package.json'));
  assert.equal(pkg.private, undefined);
  assert.equal(pkg.scripts, undefined);
  assert.deepEqual(pkg.publishConfig, {access: 'public', tag: 'next'});
  const readme = await readFile(join(root, 'node_modules/@lindemannrock/pcw/README.md'), 'utf8');
  assert.equal(readme.match(/^npm install .*$/m)?.[0], 'npm install --save-dev --save-exact ./' + archive.filename);
  assert.ok(readme.includes('`npm install --save-dev --save-exact @lindemannrock/pcw@' + version + '`'));
  const cli = join(root, 'node_modules/.bin/pcw');
  const check = (...args) => JSON.parse(run(cli, ['installation', ...args, '--project', '.', '--json'])).result;
  const installed = check('init', '--profile', 'generic-repository');
  assert.equal(installed.packageIntegrity, archive.integrity);
  assert.equal(installed.packageVersion, version);
  assert.equal(installed.status, 'valid');
  assert.deepEqual(check('validate'), installed);
  const digest = createHash('sha256').update(await readFile(archive.archivePath)).digest('hex');
  const checksum = digest + '  ' + archive.filename + '\n';
  if (output) {
    await copyFile(archive.archivePath, join(output, archive.filename), constants.COPYFILE_EXCL);
    await writeFile(join(output, 'SHA256SUMS'), checksum, {flag:'wx'});
  }
  process.stdout.write(checksum);
} finally {
  await rm(root, {recursive:true, force:true});
}
