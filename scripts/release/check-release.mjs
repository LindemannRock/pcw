/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {copyFile, mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {buildStandaloneArchive} from '../../packages/product/cli/scripts/build.mjs';

// Check the installed distribution, not the checkout: repository-only paths
// can resolve locally even when the consumer receives a broken link.
async function checkDocumentation(directory) {
  const files = new Set(await readdir(directory, {recursive: true}));
  const required = ['README.md', 'command-reference.md', 'installation-contract.md'];
  assert.ok(!files.has('specifications'), 'Workflow sources must stay external');
  assert.deepEqual(JSON.parse(await readFile(join(directory, 'distribution/catalog.json'), 'utf8')).workflows, []);
  for (const file of required) assert.ok(files.has(file), 'Missing consumer guide: ' + file);
  for (const file of files) {
    if (!file.endsWith('.md')) continue;
    assert.ok(!/^node_modules\/.*\/README\.md$/.test(file), 'Contributor README in distribution: ' + file);
    const markdown = await readFile(join(directory, file), 'utf8');
    for (const [, href] of markdown.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(https?:|mailto:)/i.test(href)) continue;
      const [path, fragment] = href.split('#');
      const target = path ? join(dirname(file), decodeURIComponent(path)).replace(/\/$/, '') : file;
      const message = `Broken package link in ${file}: ${href}`;
      assert.ok(!path.startsWith('/') && files.has(target), message);
      if (fragment && target.endsWith('.md')) {
        const text = await readFile(join(directory, target), 'utf8');
        const anchors = Array.from(text.matchAll(/^#+ +(.+)$/gm), m =>
          m[1].toLowerCase().replace(/[^\w -]/g, '').replaceAll(' ', '-'));
        assert.ok(anchors.includes(fragment), message);
      }
    }
  }
}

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
  const directory = join(root, 'node_modules/@lindemannrock/pcw');
  await checkDocumentation(directory);
  const pkg = await json(join(directory, 'package.json'));
  assert.equal(pkg.private, undefined);
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.author.name, 'Bilal Harry Lindemann');
  const license = await readFile('LICENSE');
  assert.match(license.toString(), /Copyright \(c\) 2026 LindemannRock/);
  assert.deepEqual(await readFile(join(root, 'node_modules/@lindemannrock/pcw/LICENSE')), license);
  assert.equal(pkg.scripts, undefined);
  assert.deepEqual(pkg.publishConfig, {access: 'public', tag: 'next'});
  const readme = await readFile(join(root, 'node_modules/@lindemannrock/pcw/README.md'), 'utf8');
  const sourceReadme = await readFile('packages/product/cli/README.md', 'utf8');
  assert.ok(sourceReadme.includes('[MIT License](../../../LICENSE)'));
  assert.ok(readme.includes('[MIT License](LICENSE)'));
  assert.ok(!readme.includes('../../../LICENSE'));
  assert.equal(readme.match(/^npm install .*$/m)?.[0], 'npm install --save-dev --save-exact "./' + archive.filename + '"');
  assert.ok(readme.includes('`npm install --save-dev --save-exact "@lindemannrock/pcw@' + version + '"`'));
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
