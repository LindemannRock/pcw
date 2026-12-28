/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {copyFile, lstat, mkdir, mkdtemp, readFile, realpath, readdir, rename, rm, symlink, unlink, writeFile} from 'node:fs/promises';
import {computeProfileDigest} from '@lindemannrock/pcw-orchestrator/contracts';
import {computeDistributionContentDigest, digestBytes} from '../src/distribution.mjs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

import {
  INSTALLATION_FORMAT,
  INSTALLATION_VERSION,
  PCW_STANDALONE_DISTRIBUTION,
  validateInstallationRecord,
} from '../src/index.mjs';
import {actions, handoffFlags} from '../src/guided.mjs';
import {buildStandaloneArchive} from '../scripts/build.mjs';

const execFileAsync = promisify(execFile);
const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function nextPatch(version) {
  const [major, minor, patch] = version.split('-')[0].split('.');
  return [major, minor, Number(patch) + 1].join('.');
}

test('guided menus show only relevant tasks and put the next useful action first', () => {
  const state = {installation: {status: 'valid'}, checkout: {status: 'clean'}, requests: [], savedRuns: 0};
  const ids = (patch, more) => actions({...state, ...patch}, more).map(option => option.value);
  assert.deepEqual(ids({installation: {status: 'not-initialized'}}), ['init', 'demo', 'help', 'exit']);
  assert.deepEqual(ids({installation: {status: 'blocked'}}), ['doctor', 'status', 'demo', 'help', 'exit']);
  assert.deepEqual(ids({warning: 'unreadable'}), ['doctor', 'status', 'help', 'exit']);
  assert.deepEqual(ids({checkout: {status: 'unavailable'}}), ['add', 'status', 'more', 'exit']);
  assert.deepEqual(ids({checkout: {status: 'unavailable'}, linked: 2}), ['switch', 'status', 'more', 'exit']);
  assert.deepEqual(ids({}), ['request', 'more', 'exit']);
  assert.deepEqual(ids({linked: 1, requests: [{}]}), ['saved', 'request', 'switch', 'more', 'exit']);
  assert.deepEqual(ids({savedRuns: 1}), ['saved', 'request', 'more', 'exit']);
  assert.deepEqual(ids({suite: {status: 'hold'}}), ['status', 'request', 'more', 'exit']);
  assert.deepEqual(ids({}, true), ['continue', 'start', 'add', 'doctor', 'demo', 'help', 'back', 'exit']);
  assert.deepEqual(ids({checkout: {status: 'dirty'}, manifests: true, linked: 1}, true),
    ['continue', 'discover', 'add', 'doctor', 'demo', 'help', 'back', 'exit']);
  assert.deepEqual(ids({checkout: {status: 'unavailable'}, manifests: true}, true), ['doctor', 'demo', 'help', 'back', 'exit']);
});

test('continue accepts a saved handoff as data, never arbitrary shell instructions', () => {
  const digest = 'sha256:' + 'a'.repeat(64);
  const line = 'pcw status --store "$RUNS" --run job --expected-head ' + digest;
  const args = ['--run', 'job', '--expected-head', digest];
  assert.deepEqual(handoffFlags(line), args);
  assert.deepEqual(handoffFlags(line + ' --expected-writer author'), [...args, '--expected-writer', 'author']);
  for (const other of [line + '; exit', line + ' --json', line.replace('job', '$(echo job)'), line.slice(0, -1)]) {
    assert.equal(handoffFlags(other), null);
  }
});

test('declares one bounded standalone command surface and bundled runtime owner', async () => {
  const manifest = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
  assert.deepEqual(PCW_STANDALONE_DISTRIBUTION, {
    command: 'pcw',
    commandSurface: 'product-v1',
    format: 'proof-carrying-workflows.standalone-distribution',
    installationContract: '2',
    orchestratorContract: '1',
    version: '1',
  });
  assert.deepEqual(manifest.bin, {pcw: './src/cli.mjs'});
  assert.equal(Object.hasOwn(manifest, 'bundledDependencies'), false);
  assert.deepEqual(manifest.dependencies, {
    '@lindemannrock/pcw-kernel': '0.1.0',
    '@lindemannrock/pcw-orchestrator': '0.1.0',
    '@lindemannrock/pcw-suite-store': '0.1.0',
  });
});

test('installation record validation is strict and versioned separately from the legacy workspace descriptor', () => {
  const record = {
    catalog: {digest: `sha256:${'a'.repeat(64)}`, path: 'specifications/catalog.json', pathBase: 'package-root'},
    format: INSTALLATION_FORMAT,
    installer: {id: 'npm-package-lock', lockfile: 'package-lock.json', version: '1'},
    package: {
      contentDigest: `sha256:${'b'.repeat(64)}`,
      distributionManifestDigest: `sha256:${'c'.repeat(64)}`,
      integrity: `sha512-${'A'.repeat(86)}==`,
      name: '@lindemannrock/pcw',
      request: '0.1.0',
      version: '0.1.0',
    },
    profile: {digest: `sha256:${'d'.repeat(64)}`, id: 'generic-repository', path: '.pcw/profile.json', pathBase: 'suite-root'},
    version: INSTALLATION_VERSION,
  };
  assert.equal(validateInstallationRecord(record), record);
  assert.throws(() => validateInstallationRecord({...record, approved: true}), {code: 'installation.record'});
  assert.throws(() => validateInstallationRecord({...record, version: '1'}), {code: 'installation.version'});
  assert.throws(() => validateInstallationRecord({...record, package: {...record.package, request: '^0.1.0'}}), {code: 'installation.package-request'});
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

test('installs one pinned archive and exercises installation plus an authorized run through only the consumer CLI', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-standalone-archive.')));
  try {
    const output = join(root, 'output');
    const consumer = join(root, 'consumer');
    const cache = join(root, 'cache');
    const store = join(root, 'store');
    const archive = await buildStandaloneArchive({outputDirectory: output});
    const upgradeArchive = await buildStandaloneArchive({outputDirectory: output, packageVersion: nextPatch(archive.version)});
    assert.deepEqual(archive.bundled, ['@lindemannrock/pcw-git-adapter', '@lindemannrock/pcw-kernel', '@lindemannrock/pcw-orchestrator', '@lindemannrock/pcw-suite-store']);
    assert.match(archive.distributionManifestDigest, /^sha256:[0-9a-f]{64}$/u);
    assert.match(archive.contentDigest, /^sha256:[0-9a-f]{64}$/u);

    await mkdir(join(consumer, '.pcw', 'vendor'), {recursive: true});
    const consumerArchive = join(consumer, '.pcw', 'vendor', archive.filename);
    const consumerUpgradeArchive = join(consumer, '.pcw', 'vendor', upgradeArchive.filename);
    await copyFile(archive.archivePath, consumerArchive);
    await copyFile(upgradeArchive.archivePath, consumerUpgradeArchive);
    await execFileAsync('npm', ['init', '--yes'], {cwd: consumer, encoding: 'utf8', env: {...process.env, npm_config_cache: cache, npm_config_update_notifier: 'false'}});
    await execFileAsync('npm', ['install', '--save-dev', '--ignore-scripts', '--offline', `./.pcw/vendor/${archive.filename}`], {cwd: consumer, encoding: 'utf8', env: {...process.env, npm_config_cache: cache, npm_config_update_notifier: 'false'}});
    const installedRoot = join(consumer, 'node_modules/@lindemannrock/pcw');
    for (const name of archive.bundled) {
      const dep = join(installedRoot, 'node_modules', name);
      assert.equal(JSON.parse(await readFile(join(dep, 'package.json'), 'utf8')).bin, undefined);
      for (const bin of ['cli.mjs', 'worktree-cli.mjs']) {
        await assert.rejects(lstat(join(dep, 'src', bin)), {code: 'ENOENT'});
      }
    }
    const pcw = join(consumer, 'node_modules', '.bin', 'pcw');

    const local = (...args) => execFileAsync(pcw, args, {cwd: consumer, env: {...process.env, CI: 'true'}});
    for (const command of ['init', 'continue']) {
      await assert.rejects(local(command), error => error.code === 2 && error.stderr.includes('Usage: pcw ' + command));
    }
    await assert.rejects(local('doctor', '--json'), error => error.code === 1 &&
      JSON.parse(error.stdout).result.installation.status === 'not-initialized');
    await assert.rejects(lstat(join(consumer, '.pcw/installation.json')), {code: 'ENOENT'});
    // Exercise the installed handlers in one process; only the prompt answers are scripted.
    const session = async answers => {
      const script = `
        import {guide} from './node_modules/@lindemannrock/pcw/src/guided.mjs';
        import assert from 'node:assert/strict';
        const answers = JSON.parse(process.argv[1]);
        const events = [];
        const log = message => events.push(message);
        const ui = {intro: log, outro: log, log: {info: log, success: log, warn: log, error: log},
          pickWork(target, rows) {
            const choice = answers.shift();
            if (['back', 'exit'].includes(choice)) return choice;
            assert.ok(rows[choice], 'Missing saved item ' + choice);
            return rows[choice].note;
          },
          select({message, options, initialValue}) {
            const input = answers.shift();
            const choice = input === '<Enter>' ? initialValue ?? options[0].value : input;
            if (message === 'What next?') {
              const values = options.map(item => item.value);
              if (values.includes('approve')) assert.equal(initialValue ?? values[0], 'share');
              assert.deepEqual(values.slice(values.indexOf('home')), ['home', 'exit']);
              if (values.includes('back')) assert.equal(values.at(-3), 'back');
            }
            if (message === 'Save this request?' && initialValue === 'scope') assert.ok(options.some(o => o.value === 'scope'));
            else if (options.some(o => o.value === 'yes')) assert.equal(initialValue, message === 'Create this review run?' ? 'back' : 'yes');
            assert.ok(options.some(o => o.value === choice), message + ' missing ' + choice);
            return choice;
          },
          text({message, validate}) {
            const answer = answers.shift();
            if (Array.isArray(answer)) {
              assert.match(validate(answer[0]), new RegExp(answer[1]));
              const corrected = answers.shift();
              assert.equal(validate(corrected), undefined, message);
              return corrected;
            }
            assert.equal(validate(answer), undefined, message);
            return answer;
          }};
        assert.equal(await guide(undefined, process, '', ui), 0);
        assert.deepEqual(answers, []);
        assert.equal(events.at(-1), 'Session closed.');
        console.log(events.join('\\n'));
      `;
      return (await execFileAsync(process.execPath, ['--input-type=module', '-e', script, JSON.stringify(answers)],
        {cwd: consumer, env: {...process.env, PCW_LOCAL_DIR: join(root, 'notes')}})).stdout;
    };
    await session(['init', 'back', 'init', 'cancel', 'demo', 'done', 'exit']);
    await assert.rejects(lstat(join(consumer, '.pcw/installation.json')), {code: 'ENOENT'});
    const setup = await session(['init', 'yes', 'status', 'more', 'help', 'back', 'back', 'exit']);
    assert.match(setup, /Project setup complete/);
    assert.match(setup, /not a readable Git project/);
    assert.doesNotMatch(setup, /sha256:/);
    assert.match(await session(['more', 'doctor', 'details', 'back', 'exit']), /installation digest: sha256:/);
    await session(['add', '/back', 'exit']);
    const projects = [join(root, 'east', 'shop'), join(root, 'west', 'shop')];
    for (const directory of projects) {
      await mkdir(directory, {recursive: true});
      await execFileAsync('git', ['init', '-q'], {cwd: directory});
      await execFileAsync('git', ['-c', 'user.name=Example', '-c', 'user.email=test@example.invalid',
        'commit', '-q', '--allow-empty', '-m', 'baseline'], {cwd: directory});
      assert.match(await session([...(directory === projects[0] ? [] : ['switch']), 'add', directory, 'yes', 'exit']), /No uncommitted changes/);
      if (directory === projects[0]) {
        assert.match(await session(['request', 'East only', 'Result', 'yes', 'exit']), /Request saved/);
      }
    }
    assert.match(await session([projects[0], 'saved', '0', 'exit']), /East only/);
    assert.doesNotMatch(await session([projects[1], 'exit']), /1 saved request|East only/);
    await rename(projects[1], projects[1] + '-moved');
    assert.match(await session([projects[1], projects[0], 'exit']), /moved or was replaced/);
    await rename(projects[1] + '-moved', projects[1]);
    const initialized = JSON.parse((await execFileAsync(pcw, ['installation', 'init', '--project', consumer, '--profile', 'generic-repository', '--json'], {encoding: 'utf8'})).stdout).result;
    assert.equal(initialized.status, 'valid');
    assert.equal(initialized.packageVersion, archive.version);
    assert.equal(initialized.profileId, 'generic-repository');
    assert.equal(initialized.contentDigest, archive.contentDigest);
    assert.deepEqual(JSON.parse((await execFileAsync(pcw, ['installation', 'validate', '--project', consumer, '--json'], {encoding: 'utf8'})).stdout).result, initialized);
    assert.deepEqual(JSON.parse((await execFileAsync(pcw, ['installation', 'init', '--project', consumer, '--profile', 'generic-repository', '--json'], {encoding: 'utf8'})).stdout).result, initialized);

    const installationBytes = await readFile(join(consumer, '.pcw', 'installation.json'), 'utf8');
    const profileBytes = await readFile(join(consumer, '.pcw', 'profile.json'), 'utf8');
    assert.equal(installationBytes.includes(root), false);
    assert.equal(profileBytes.includes(root), false);

    await writeFile(join(consumer, '.gitignore'), 'node_modules/\n');
    await writeFile(join(consumer, 'README.md'), 'consumer baseline\n');
    await execFileAsync('git', ['init', '--quiet'], {cwd: consumer});
    await execFileAsync('git', ['config', 'user.email', 'pcw@example.invalid'], {cwd: consumer});
    await execFileAsync('git', ['config', 'user.name', 'PCW Consumer Test'], {cwd: consumer});
    await execFileAsync('git', ['add', '.'], {cwd: consumer});
    await execFileAsync('git', ['commit', '--quiet', '-m', 'consumer baseline'], {cwd: consumer});

    const snapshot = JSON.parse((await execFileAsync(pcw, ['target', 'snapshot', '--target', consumer, '--json'], {encoding: 'utf8'})).stdout).result;
    assert.equal(snapshot.changeCount, 0);
    const request = ['request', 'Customer link', 'Winter Sale becomes winter-sale'];
    const damaged = join(root, 'notes', (await readdir(join(root, 'notes')))[0], 'invalid.json');
    await writeFile(damaged, '{}');
    assert.match(await session(['doctor', 'exit']), /Local notes could not be read/);
    await unlink(damaged);
    const inventory = () => readdir(join(root, 'notes'), {recursive: true});
    const beforeCancel = await inventory();
    await session([...request, 'cancel', 'exit']);
    assert.deepEqual(await inventory(), beforeCancel);
    await assert.rejects(lstat(join(consumer, '.pcw/local')), {code: 'ENOENT'});
    assert.match(await session([...request, 'yes', 'exit']), /Request saved/);
    const reopened = () => session(['saved', '0', 'exit']);
    const withNotes = (...args) => execFileAsync(pcw, args, {cwd: consumer, env: {...process.env, PCW_LOCAL_DIR: join(root, 'notes')}});
    const [pendingRequest] = JSON.parse((await withNotes('status', '--json')).stdout).result.requests;
    const requestPath = join(consumer, '.pcw/local/requests', pendingRequest.id + '.json');
    assert.equal((await lstat(requestPath)).mode & 0o777, 0o600);
    assert.equal((await readFile(requestPath, 'utf8')).includes(consumer), false);
    assert.deepEqual(await inventory(), beforeCancel);
    assert.equal((await execFileAsync('git', ['status', '--porcelain'], {cwd: consumer})).stdout, '');
    const shared = (await withNotes('request', 'show', pendingRequest.id)).stdout;
    assert.match(shared, /Winter Sale becomes winter-sale/);
    assert.match(shared, /PCW cannot tell/);
    assert.ok(!shared.includes(root));
    await assert.rejects(withNotes('request', 'show', pendingRequest.id, '--target', projects[0]), {code: 1});
    assert.match(await reopened(), /Winter Sale becomes winter-sale/);
    assert.match(await reopened(), /Project files unchanged/);
    await writeFile(join(consumer, 'README.md'), 'changed\n');
    assert.match(await reopened(), /Files changed since this request/);
    assert.match(await session(['saved', '0', 'changes', 'back', 'exit']), /cannot reconstruct an exact file list/);
    await writeFile(join(consumer, 'README.md'), 'consumer baseline\n');
    assert.match(await session(['saved', '0', 'share', 'back', 'back', 'back', 'exit']), /PCW cannot tell/);
    assert.match(await session(['switch', consumer, 'exit']), /1 saved request/);
    assert.match(await session(['more', 'discover', 'back', 'exit']), /Direct dependency declarations/);
    const abandoned = await session(['more', 'start', 'unapproved', 'unused', 'back', 'another', 'cancel',
      'more', 'continue', 'example', '/back', '/cancel', 'more', 'start', '/exit']);
    assert.match(abandoned, /Session closed/);
    for (const name of ['unused', 'another']) await assert.rejects(lstat(join(consumer, name)), {code: 'ENOENT'});
    for (const command of ['doctor', 'status']) {
      const {stdout, stderr} = await local(command, '--json', '--target', '.');
      const result = JSON.parse(stdout).result;
      assert.equal(stderr, '');
      assert.equal(result.claims, 'unchecked');
      assert.equal(result.installation.installationDigest, initialized.installationDigest);
      assert.equal(result.checkout.status, 'clean');
      assert.equal(result.checkout.snapshot, snapshot.snapshot);
      await assert.rejects(local(command, '--target', join(root, 'missing')), {code: 1});
      await assert.rejects(local(command, '--json', '--json'), {code: 2});
    }
    const intro = (await execFileAsync(pcw, [])).stdout;
    assert.match(intro, /pcw status.*certificates/);
    assert.doesNotMatch(intro, /pcw (draft|run|installation|continue) /);
    const reference = (await execFileAsync(pcw, ['help', 'all'])).stdout;
    for (const command of ['target', 'suite', 'continue', 'request', 'work', 'installation', 'run', 'draft']) {
      assert.ok(reference.includes('pcw ' + command + ' '));
    }
    for (const topic of ['demo', 'status', 'resume']) {
      for (const args of [['help', topic], [topic, '-h'], [topic, '--help']]) {
        assert.ok((await execFileAsync(pcw, args)).stdout.includes('Usage: pcw ' + topic));
      }
    }
    const compareArgs = ['target', 'compare', '--target', consumer, '--expected', snapshot.snapshot];
    assert.match((await execFileAsync(pcw, compareArgs)).stdout, /Comparison: matches. No claims verified/);
    const follow = (...steps) => session(['saved', '0', ...steps, 'exit']);
    const preference = join(root, 'notes', 'owner.json');
    await follow('approve', 'owner', 'cancel');
    await assert.rejects(lstat(preference), {code: 'ENOENT'});
    assert.match(await reopened(), /No review recorded for this version/);
    assert.match(await follow('approve', 'Alex Rivera', 'confirm'), /Scope approved by Alex Rivera/);
    assert.equal((await lstat(preference)).mode & 0o777, 0o600);
    assert.equal(JSON.parse(await readFile(preference)).name, 'Alex Rivera');
    assert.match(await session(['switch', projects[0], 'saved', '0', 'approve', 'cancel', 'exit']), /Approving owner: Alex Rivera/);
    assert.match(await session(['switch', projects[0], 'saved', '0', 'exit']), /No review recorded for this version/);
    assert.match(await follow('begin', 'investigator', 'confirm'), /Review in progress/);
    assert.match(await follow('instructions', 'back'), /Investigate this behavior[\s\S]+approved by Alex Rivera[\s\S]+pcw target compare --target \. --expected git-tree:[\s\S]+limitations to Alex Rivera for request/);
    assert.match(await follow('submit', ['other', 'assigned investigator'], 'investigator', 'Observed winter-sale from Winter Sale', 'met', 'confirm'), /Independent check needed/);
    assert.match(await follow('instructions', 'back'), /Independently reproduce/);
    await writeFile(join(consumer, 'README.md'), 'changed again\n');
    assert.match(await reopened(), /Historical only/);
    await writeFile(join(consumer, 'README.md'), 'consumer baseline\n');
    assert.match(await follow('validate', ['INVESTIGATOR', 'cannot validate'], 'other', 'Checked the value independently', 'valid', 'confirm'), /Requirement met · confirmed by the validator/);
    assert.match(await reopened(), /Checked the value independently/);
    const accepted = JSON.parse((await withNotes('status', '--json')).stdout).result;
    assert.equal(accepted.requests[0].review.state, 'validated');
    assert.equal(accepted.claims, 'unchecked');
    assert.match(accepted.nextAction, /No further action for this review/);
    const sharedReview = (await withNotes('request', 'show', pendingRequest.id)).stdout;
    assert.match(sharedReview, /Requirement met · confirmed by the validator/);
    const privateDetails = /Alex Rivera|Observed winter-sale|Checked the value independently/;
    assert.doesNotMatch(sharedReview, privateDetails);
    for (const flags of [[], ['--json']]) {
      const diagnostic = (await withNotes('doctor', ...flags)).stdout;
      assert.doesNotMatch(diagnostic, privateDetails);
      assert.doesNotMatch(diagnostic, /Customer link|Winter Sale/);
      assert.doesNotMatch((await withNotes('status', ...flags)).stdout, privateDetails);
    }
    assert.doesNotMatch(await session(['more', 'doctor', 'details', 'back', 'exit']), privateDetails);
    assert.match(await follow('details', 'back'), /Review: Requirement met · confirmed/);
    await writeFile(join(consumer, 'README.md'), 'change after acceptance\n');
    assert.match(await follow('details', 'technical', 'back', 'back'), /review \/ decision: valid \(historical only\)/);
    await writeFile(join(consumer, 'README.md'), 'consumer baseline\n');
    const moved = consumer + '-renamed';
    await rename(consumer, moved);
    try {
      const reopened = await execFileAsync(join(moved, 'node_modules/.bin/pcw'), ['status', '--json'],
        {cwd: moved, env: {...process.env, PCW_LOCAL_DIR: join(root, 'notes')}});
      assert.deepEqual(JSON.parse(reopened.stdout).result.requests, accepted.requests);
    } finally { await rename(moved, consumer); }
    const reviewFolder = join(root, 'notes', (await readdir(join(root, 'notes'))).find(name => name.endsWith(pendingRequest.id)));
    await rename(reviewFolder, reviewFolder + '-missing');
    assert.match(await reopened(), /history incomplete/);
    await rename(reviewFolder + '-missing', reviewFolder);
    const marker = join(consumer, '.pcw/local/reviews', pendingRequest.id + '.json');
    await rename(marker, marker + '-missing');
    assert.match(await reopened(), /history incomplete/);
    await rename(marker + '-missing', marker);
    await rename(join(reviewFolder, '4.json'), join(reviewFolder, 'saved-head'));
    assert.match(await reopened(), /history incomplete/);
    await rename(join(reviewFolder, 'saved-head'), join(reviewFolder, '4.json'));
    await writeFile(join(consumer, 'README.md'), 'different tree\n');
    assert.match(await reopened(), /Historical only/);
    await writeFile(join(consumer, 'README.md'), 'consumer baseline\n');
    assert.match(await reopened(), /Requirement met · confirmed by the validator/);
    const authority = {
      baselineSnapshot: snapshot.snapshot,
      domainAuthorityDigest: `sha256:${'a'.repeat(64)}`,
      format: 'proof-carrying-workflows.run-authority',
      id: 'consumer-authority',
      profileDigest: initialized.profileDigest,
      profileId: initialized.profileId,
      version: '1',
      workflowId: 'review',
    };
    const authorityPath = join(root, 'authority.json');
    const resultPath = join(root, 'result.txt');
    const reportPath = join(root, 'report.txt');
    await writeFile(authorityPath, JSON.stringify(authority));
    await writeFile(resultPath, 'implemented result\n');
    await writeFile(reportPath, 'independent validation\n');
    const skipped = await session(['request', 'Check the newsletter link', '', 'yes', 'share', 'back', 'exit']);
    assert.match(skipped, /Check the newsletter link/);
    assert.doesNotMatch(skipped, /Expected:|git-tree:|undefined/);
    assert.match(await follow('approve', 'change', 'Other Owner', 'cancel'), /Approving owner: Other Owner/);
    assert.equal(JSON.parse(await readFile(preference)).name, 'Alex Rivera');
    const declined = await follow('approve', 'change', 'owner', 'confirm', 'begin', 'writer', 'confirm',
      'submit', 'writer', 'Could not demonstrate the expected link', 'inconclusive', 'confirm',
      'validate', 'reviewer', 'Evidence insufficient', 'invalid', 'confirm');
    assert.match(declined, /Rejected by the validator/);
    assert.doesNotMatch(declined, /Actor:/);
    assert.equal(JSON.parse(await readFile(preference)).name, 'owner');
    assert.match(await session(['saved', '1', 'exit']), /Scope approved by Alex Rivera/);
    assert.match(await follow('refresh', 'new'), /Request saved/);
    assert.match(await reopened(), /No review recorded for this version/);
    const latest = JSON.parse((await withNotes('status', '--json')).stdout).result.requests;
    assert.equal(latest[0].previousId, latest[1].id);
    assert.match(await session(['saved', '0', 'history', latest[1].id, 'exit']), /Rejected by the validator/);
    assert.match(await session(['saved', '1', 'exit']), /Scope approved by Alex Rivera/);
    // Return to a connected project, inspect an actual commit and continue
    // from the comparison without returning to the request menu.
    const east = projects[0];
    await writeFile(join(east, 'guide.txt'), 'Updated shop guide\n');
    await execFileAsync('git', ['add', 'guide.txt'], {cwd: east});
    await execFileAsync('git', ['-c', 'user.name=Example', '-c', 'user.email=test@example.invalid',
      'commit', '-qm', 'update guide'], {cwd: east});
    const visit = (...steps) => session(['switch', east, 'saved', '0', ...steps, 'exit']);
    const preview = await visit('<Enter>', '<Enter>', 'back', 'refresh', 'back', 'refresh', 'cancel');
    assert.match(preview, /Added +"guide.txt"/);
    assert.match(preview, /\+Updated shop guide/);
    assert.doesNotMatch(preview, /Request saved/);
    const revised = await visit('<Enter>', '<Enter>', '<Enter>', '<Enter>', 'src', '<Enter>');
    assert.match(revised, /Version 2/);
    assert.match(revised, /Files in scope: "src"/);
    const eastNotes = JSON.parse((await withNotes('status', '--target', east, '--json')).stdout).result.requests;
    assert.equal(eastNotes.length, 2);
    assert.equal(eastNotes[0].previousId, eastNotes[1].id);
    assert.equal(eastNotes[0].review, undefined);
    assert.match(await visit('<Enter>', 'back'), /Copy this request/);
    assert.match(await visit('history', eastNotes[1].id, 'changes', 'diff', 'home'), /Updated shop guide/);
    const guidedStore = join(root, 'guided-store');
    assert.match(await session(['more', 'start', authorityPath, guidedStore, 'yes', 'exit']), /Review run created/);
    assert.match(await reopened(), /Handoff: matched/);
    const notesDir = join(consumer, '.pcw', 'local');
    const folder = 'handoffs';
    const entries = await Promise.all((await readdir(join(notesDir, folder))).map(async name =>
      JSON.parse(await readFile(join(notesDir, folder, name), 'utf8'))));
    const guidedId = handoffFlags(entries.find(entry => entry.kind === 'run').line)[1];
    await local('run', 'begin', '--store', guidedStore, '--run', guidedId, '--implementer', 'example', '--json');
    assert.match(await reopened(), /HOLD/);
    const started = JSON.parse((await execFileAsync(pcw, ['run', 'start', '--profile', join(consumer, '.pcw', 'profile.json'), '--workflow', 'review', '--target', consumer, '--authority', authorityPath, '--store', store, '--json'], {encoding: 'utf8'})).stdout).result;
    const handoffArgs = ['status', '--store', store, '--run', started.runId];
    const handoff = async (...args) => JSON.parse((await execFileAsync(pcw, [...handoffArgs, ...args, '--json'])).stdout).result;
    const guarded = (run, writer) => ['--expected-head', run.headEventDigest, ...(writer ? ['--expected-writer', writer] : [])];
    const held = (...conflicts) => error => {
      assert.equal(error.code, 1);
      assert.equal(error.stderr, '');
      const {ok, result} = JSON.parse(error.stdout);
      assert.equal(ok, true);
      assert.equal(result.handoff.status, 'hold');
      assert.deepEqual(result.handoff.conflicts, conflicts);
      assert.match(result.nextAction, /^HOLD/);
      return true;
    };
    assert.match(await session(['more', 'continue', 'example', join(root, 'missing-store'), '/cancel', 'exit']), /Review folder not found/);
    assert.match(await session(['more', 'continue', 'example', store,
      'sha256:' + '0'.repeat(64), '-', 'exit']), /Check the saved run ID/);
    const initial = await handoff();
    assert.equal(initial.handoff, undefined);
    const saved = 'pcw status --store "$RUNS" --run ' + started.runId + ' --expected-head ' + started.headEventDigest;
    assert.match(await session(['more', 'continue', saved, store, 'exit']), /Handoff: matched/);
    assert.match(await session(['more', 'continue', saved + ' --expected-writer other', store, 'details', 'back', 'exit']), /HOLD/);
    await assert.rejects(handoff(...guarded(initial.run, 'writer-1')), held('writer-mismatch'));
    for (const args of [['--expected-writer', 'writer-1'], ['--expected-head', 'invalid'],
      guarded(initial.run, 'bad name'), [...guarded(initial.run), ...guarded(initial.run)]]) {
      await assert.rejects(handoff(...args), {code: 2});
    }
    assert.equal((await handoff()).run.state, 'externally-authorized');
    await execFileAsync(pcw, ['run', 'begin', '--store', store, '--run', started.runId, '--implementer', 'writer-1', '--json'], {encoding: 'utf8'});
    const active = (await handoff()).run;
    assert.equal(active.implementer, 'writer-1');
    assert.deepEqual((await handoff(...guarded(active, 'writer-1'))).handoff,
      {status: 'matched', conflicts: [], writerChecked: true});
    await assert.rejects(handoff(...guarded(active, 'writer-2')), held('writer-mismatch'));
    await assert.rejects(handoff(...guarded(initial.run)), held('head-mismatch'));
    assert.deepEqual((await handoff()).run, active);
    await execFileAsync(pcw, ['run', 'submit', '--store', store, '--run', started.runId, '--implementer', 'writer-1', '--result', resultPath, '--json'], {encoding: 'utf8'});
    const pending = await handoff();
    await assert.rejects(handoff(...guarded(active, 'writer-2'), '--strict'), held('head-mismatch', 'writer-mismatch'));
    await assert.rejects(execFileAsync(pcw, [...handoffArgs, ...guarded(active)]),
      e => e.code === 1 && e.stdout.includes('head-mismatch') && e.stdout.includes('HOLD') && !e.stdout.includes(pending.nextAction));
    assert.equal((await handoff(...guarded(pending.run))).handoff.writerChecked, false);
    await assert.rejects(handoff(...guarded(pending.run), '--strict'), {code: 1});
    assert.equal(pending.run.state, 'awaiting-validation');
    assert.equal(pending.run.validator, null);
    assert.match(pending.nextAction, /different reviewer/);
    assert.equal(pending.run.resultDigest, digestBytes(await readFile(resultPath)));
    const human = (await execFileAsync(pcw, handoffArgs)).stdout;
    assert.ok(human.includes(pending.nextAction));
    assert.ok(!human.includes(root) && !human.includes('implemented result'));
    await execFileAsync(pcw, ['run', 'validate', '--store', store, '--run', started.runId, '--validator', 'validator-1', '--decision', 'valid', '--report', reportPath, '--json'], {encoding: 'utf8'});
    assert.equal(JSON.parse((await execFileAsync(pcw, ['run', 'show', '--store', store, '--run', started.runId, '--json'], {encoding: 'utf8'})).stdout).result.state, 'validated');
    assert.equal(JSON.parse((await execFileAsync(pcw, ['run', 'verify', '--store', store, '--run', started.runId, '--json'], {encoding: 'utf8'})).stdout).result.state, 'validated');

    await writeFile(join(consumer, 'README.md'), 'consumer changed\n');
    const changedSnapshot = JSON.parse((await execFileAsync(pcw, ['target', 'snapshot', '--target', consumer, '--json'], {encoding: 'utf8'})).stdout).result;
    await assert.rejects(execFileAsync(pcw, [...compareArgs, '--json']), error =>
      error.code === 1 && JSON.parse(error.stdout).result.snapshot === changedSnapshot.snapshot);
    const historical = await handoff();
    assert.equal(historical.run.validator, 'validator-1');
    assert.equal(historical.run.reportDigest, digestBytes(await readFile(reportPath)));
    assert.equal(historical.run.state, 'validated');
    assert.equal(historical.history, 'verified');
    assert.equal(historical.currentness, 'unchecked');
    await assert.rejects(execFileAsync(pcw, [...handoffArgs, '--strict']), {code: 1});
    assert.equal(changedSnapshot.changeCount, 1);
    assert.notEqual(changedSnapshot.snapshot, snapshot.snapshot);
    assert.equal(JSON.parse((await local('status', '--json')).stdout).result.checkout.status, 'dirty');
    await assert.rejects(execFileAsync(pcw, ['run', 'start', '--profile', join(consumer, '.pcw', 'profile.json'), '--workflow', 'review', '--target', consumer, '--authority', authorityPath, '--store', join(root, 'stale-store'), '--json'], {encoding: 'utf8'}), (error) => {
      assert.equal(error.code, 2);
      assert.equal(JSON.parse(error.stdout).error.code, 'run.baseline-mismatch');
      return true;
    });
    await writeFile(join(consumer, 'README.md'), 'consumer baseline\n');

    for (const terminal of ['interrupted', 'validation-rejected']) {
      await writeFile(authorityPath, JSON.stringify({...authority, id: terminal}));
      const invoke = async (...args) => JSON.parse((await execFileAsync(pcw, [...args, '--store', store, '--json'])).stdout).result;
      const {runId} = await invoke('run', 'start', '--profile', join(consumer, '.pcw/profile.json'),
        '--workflow', 'review', '--target', consumer, '--authority', authorityPath);
      if (terminal === 'interrupted') {
        await invoke('run', 'interrupt', '--run', runId, '--actor', 'owner', '--reason', 'private context');
      } else {
        await invoke('run', 'begin', '--run', runId, '--implementer', 'writer-1');
        await invoke('run', 'submit', '--run', runId, '--implementer', 'writer-1', '--result', resultPath);
        await invoke('run', 'validate', '--run', runId, '--validator', 'validator-1', '--decision', 'invalid', '--report', reportPath);
      }
      const last = await invoke('status', '--run', runId);
      assert.equal(last.run.state, terminal);
      assert.equal((await invoke('status', '--run', runId, ...guarded(last.run))).nextAction, last.nextAction);
      assert.match(last.nextAction, terminal === 'interrupted' ? /new external authority/ : /rejection with the owner/);
      assert.ok(!JSON.stringify(last).includes('private context'));
    }

    const manifestPath = join(consumer, 'node_modules', '@lindemannrock', 'pcw', 'distribution', 'manifest.json');
    const originalManifest = await readFile(manifestPath);
    await writeFile(manifestPath, Buffer.concat([originalManifest, Buffer.from(' ')]));
    await assert.rejects(execFileAsync(pcw, ['installation', 'validate', '--project', consumer, '--json'], {encoding: 'utf8'}), (error) => {
      assert.equal(error.code, 2);
      assert.equal(JSON.parse(error.stdout).error.code, 'installation.archive-manifest');
      return true;
    });
    await writeFile(manifestPath, originalManifest);
    assert.equal(JSON.parse((await execFileAsync(pcw, ['installation', 'validate', '--project', consumer, '--json'], {encoding: 'utf8'})).stdout).result.status, 'valid');

    await execFileAsync('npm', ['install', '--save-dev', '--ignore-scripts', '--offline', `./.pcw/vendor/${upgradeArchive.filename}`], {cwd: consumer, encoding: 'utf8', env: {...process.env, npm_config_cache: cache, npm_config_update_notifier: 'false'}});
    await assert.rejects(execFileAsync(pcw, ['installation', 'validate', '--project', consumer, '--json'], {encoding: 'utf8'}), (error) => {
      assert.equal(error.code, 2);
      assert.equal(JSON.parse(error.stdout).error.code, 'installation.identity-mismatch');
      return true;
    });
    await assert.rejects(execFileAsync(pcw, ['installation', 'update', '--project', consumer, '--expected', `sha256:${'f'.repeat(64)}`, '--json'], {encoding: 'utf8'}), (error) => {
      assert.equal(JSON.parse(error.stdout).error.code, 'installation.expected-mismatch');
      return true;
    });
    const upgraded = JSON.parse((await execFileAsync(pcw, ['installation', 'update', '--project', consumer, '--expected', initialized.installationDigest, '--json'], {encoding: 'utf8'})).stdout).result;
    assert.equal(upgraded.packageVersion, upgradeArchive.version);
    assert.equal(upgraded.previousInstallationDigest, initialized.installationDigest);
    assert.equal(JSON.parse((await execFileAsync(pcw, ['installation', 'validate', '--project', consumer, '--json'], {encoding: 'utf8'})).stdout).result.installationDigest, upgraded.installationDigest);

    await execFileAsync('npm', ['install', '--save-dev', '--ignore-scripts', '--offline', `./.pcw/vendor/${archive.filename}`], {cwd: consumer, encoding: 'utf8', env: {...process.env, npm_config_cache: cache, npm_config_update_notifier: 'false'}});
    const rolledBack = JSON.parse((await execFileAsync(pcw, ['installation', 'update', '--project', consumer, '--expected', upgraded.installationDigest, '--json'], {encoding: 'utf8'})).stdout).result;
    assert.equal(rolledBack.packageVersion, archive.version);
    assert.equal(rolledBack.installationDigest, initialized.installationDigest);
    assert.equal(JSON.parse((await execFileAsync(pcw, ['installation', 'validate', '--project', consumer, '--json'], {encoding: 'utf8'})).stdout).result.installationDigest, initialized.installationDigest);

    assert.equal(JSON.parse(await readFile(join(consumer, 'node_modules', '@lindemannrock', 'pcw', 'package.json'), 'utf8')).name, '@lindemannrock/pcw');
    await execFileAsync('npm', ['uninstall', '--ignore-scripts', '--offline', '@lindemannrock/pcw'], {cwd: consumer, encoding: 'utf8', env: {...process.env, npm_config_cache: cache, npm_config_update_notifier: 'false'}});
    await assert.rejects(readFile(join(consumer, 'node_modules', '@lindemannrock', 'pcw', 'package.json')));
    assert.equal(JSON.parse(await readFile(join(consumer, '.pcw', 'installation.json'), 'utf8')).format, INSTALLATION_FORMAT);
    assert.equal(JSON.parse(await readFile(join(consumer, '.pcw', 'profile.json'), 'utf8')).id, 'generic-repository');
    assert.equal((await readFile(consumerArchive)).length > 0, true);
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('installed commands reject linked package directories and ancestors without changing adopter records', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-local-installation.')));
  try {
    const consumer = join(root, 'consumer');
    await mkdir(consumer);
    await writeFile(join(consumer, 'package.json'), JSON.stringify({name: 'local-consumer', version: '1.0.0', private: true}));
    const archive = await buildStandaloneArchive({outputDirectory: consumer});
    await execFileAsync('npm', ['install', '--save-dev', '--save-exact', '--ignore-scripts', '--offline', `./${archive.filename}`], {
      cwd: consumer,
      encoding: 'utf8',
      env: {...process.env, npm_config_cache: join(root, 'cache'), npm_config_update_notifier: 'false'},
    });
    const pcw = join(consumer, 'node_modules', '.bin', 'pcw');
    const invoke = (...args) => execFileAsync(pcw, ['installation', ...args, '--project', consumer, '--json'], {encoding: 'utf8'});
    // npm's executable symlink is supported; its package directories must be local.
    assert.equal((await lstat(pcw)).isSymbolicLink(), true);
    const accepted = JSON.parse((await invoke('init', '--profile', 'generic-repository')).stdout).result;
    const state = join(consumer, '.pcw');
    const originalRecord = await readFile(join(state, 'installation.json'));
    const originalProfile = await readFile(join(state, 'profile.json'));
    const rejectLink = async (...args) => assert.rejects(invoke(...args), (error) => {
      assert.equal(error.code, 2);
      assert.deepEqual(JSON.parse(error.stdout), {error: {code: 'installation.package-not-local'}, ok: false});
      assert.equal(error.stderr, '');
      return true;
    });

    for (const relative of ['node_modules/@lindemannrock/pcw', 'node_modules/@lindemannrock', 'node_modules']) {
      const local = join(consumer, relative);
      const external = join(root, 'external-package-directory');
      await rename(local, external);
      try {
        await symlink(external, local, 'dir');
        await rejectLink('validate');
        await rejectLink('update', '--expected', accepted.installationDigest);
        await rejectLink('init', '--profile', 'generic-repository');
        assert.deepEqual(await readFile(join(state, 'installation.json')), originalRecord);
        assert.deepEqual(await readFile(join(state, 'profile.json')), originalProfile);
        const savedState = join(root, 'saved-state');
        await rename(state, savedState);
        try {
          await rejectLink('init', '--profile', 'generic-repository');
          await assert.rejects(lstat(state), {code: 'ENOENT'});
        } finally { await rename(savedState, state); }
      } finally {
        await unlink(local).catch((error) => { if (error.code !== 'ENOENT') throw error; });
        await rename(external, local);
      }
      assert.deepEqual(JSON.parse((await invoke('validate')).stdout).result, accepted);
    }
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('guards installation identity through the packed consumer command', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-install-guards.')));
  const consumer = join(root, 'consumer');
  const env = {...process.env, npm_config_cache: join(root, 'cache'), npm_config_offline: 'true', npm_config_update_notifier: 'false'};
  const npm = (args, cwd = consumer) => execFileAsync('npm', args, {cwd, env});
  const pcw = join(consumer, 'node_modules/.bin/pcw');
  const invoke = (...args) => execFileAsync(pcw, ['installation', ...args, '--project', consumer, '--json'], {encoding: 'utf8', env});
  const rejected = (command, code) => assert.rejects(command, (error) => {
    assert.equal(error.code, 2);
    assert.equal(JSON.parse(error.stdout).error.code, code);
    return true;
  });
  const record = join(consumer, '.pcw/installation.json');
  const profile = join(consumer, '.pcw/profile.json');
  try {
    await mkdir(consumer);
    await writeFile(join(consumer, 'package.json'), JSON.stringify({name: 'guard-consumer', version: '1.0.0', private: true}));
    const a = await buildStandaloneArchive({outputDirectory: consumer});
    const install = ['install', '--ignore-scripts', '--save-dev', '--offline'];
    await npm([...install, `./${a.filename}`]);
    const init = () => invoke('init', '--profile', 'generic-repository');
    const accepted = JSON.parse((await init()).stdout).result;
    const update = () => invoke('update', '--expected', accepted.installationDigest);
    const oldRecord = await readFile(record);
    const oldProfile = await readFile(profile);
    const unchanged = async () => {
      assert.deepEqual(await readFile(record), oldRecord);
      assert.deepEqual(await readFile(profile), oldProfile);
    };
    const freshInit = async (code) => {
      const state = join(consumer, '.pcw');
      const saved = join(root, 'saved');
      await rename(state, saved);
      try {
        await rejected(init(), code);
        await assert.rejects(lstat(state), {code: 'ENOENT'});
      } finally {
        await rm(state, {recursive: true, force: true});
        await rename(saved, state);
      }
    };

    await t.test('rejects peer, lock-only and unsaved top-level legacy installations', async () => {
      const legacy = join(root,'legacy');
      await mkdir(legacy);
      await writeFile(join(legacy,'package.json'), JSON.stringify({
        name:'@proof-carrying-workflows/cli', version:'0.20.0', bin:{pcw:'old.mjs'},
      }));
      await writeFile(join(legacy,'old.mjs'), '#!/usr/bin/env node\nprocess.exit(99);\n');
      await npm(['pack','--ignore-scripts'],legacy);
      const archive = join(legacy,'proof-carrying-workflows-cli-0.20.0.tgz');
      const path = join(consumer,'package.json');
      const lock = join(consumer,'package-lock.json');
      const original = await readFile(path);
      const lockBytes = await readFile(lock);
      // Invoke the new entry directly even when npm gives the legacy binary the link.
      const cli = join(consumer,'node_modules/@lindemannrock/pcw/src/cli.mjs');
      const conflict = async (...args) => rejected(execFileAsync(process.execPath,
        [cli,'installation',...args,'--project',consumer,'--json'], {env,encoding:'utf8'}), 'installation.package-conflict');
      const check = async () => {
        await conflict('init','--profile','generic-repository');
        await conflict('validate');
        await conflict('update','--expected',accepted.installationDigest);
        await unchanged();
      };
      const restore = async () => {
        await writeFile(path,original);
        await writeFile(lock,lockBytes);
        await npm(['ci','--ignore-scripts']);
      };
      try {
        await npm(['install','--save-peer','--ignore-scripts',archive]);
        await npm(['ci','--ignore-scripts']);
        assert.ok(JSON.parse(await readFile(path)).peerDependencies['@proof-carrying-workflows/cli']);
        const oldPath = join(consumer,'node_modules/@proof-carrying-workflows/cli');
        assert.ok((await lstat(oldPath)).isDirectory());
        await check();
        const peerLock = await readFile(lock);
        const peerManifest = await readFile(path);
        await restore();
        await writeFile(lock,peerLock);
        await check();
        await writeFile(lock,lockBytes);
        await writeFile(path,peerManifest);
        await check();
        await writeFile(path,original);
        await npm(['install','--no-save','--ignore-scripts',archive]);
        assert.ok((await lstat(oldPath)).isDirectory());
        assert.deepEqual(await readFile(lock),lockBytes);
        await check();
      } finally { await restore(); }
      await invoke('validate');
    });

    await t.test('requires a canonical full SHA-512 lock digest', async () => {
      const path = join(consumer, 'package-lock.json');
      const bytes = await readFile(path);
      const lock = JSON.parse(bytes);
      try {
        for (const integrity of ['sha512-AA==', `sha512-${'A'.repeat(85)}B==`]) {
          lock.packages['node_modules/@lindemannrock/pcw'].integrity = integrity;
          await writeFile(path, JSON.stringify(lock));
          await freshInit('installation.lockfile-package');
          await rejected(invoke('validate'), 'installation.lockfile-package');
          await rejected(update(), 'installation.lockfile-package');
          await unchanged();
        }
      } finally { await writeFile(path, bytes); }
    });

    await t.test('requires an exact guarded transition from the published legacy identity', async () => {
      const legacy = JSON.parse(oldRecord);
      legacy.package = {
        name: '@proof-carrying-workflows/cli', version: '0.20.0',
        request: 'file:vendor/proof-carrying-workflows-cli-0.20.0.tgz',
        integrity: 'sha512-LpxOhVifDs5lHmJ4wOCFBNXwe9Z3No/IN27JiXEDrtwrHZYr40H3bIsVls9fe03OEanriIuapkfCU015NRxb0Q==',
        distributionManifestDigest: 'sha256:e3389e9a0e6ccf3450e695aff9ce77d3bbd74517576c5ea5d1f87ef103fc1972',
        contentDigest: 'sha256:f03d15a70c0399947f0d8aad26defb0b2507cfdf8ba66f5104db4c252d32191b',
      };
      legacy.catalog.path = 'specifications/catalog.json';
      legacy.catalog.digest = 'sha256:d837ff630399573219569ea833f77d0390c721d627e4a99e524fb86a4539435a';
      legacy.profile.digest = 'sha256:fc73007bd03ff9088af4df481b57327e0881d0f38ab2a2dfb50d3b5fc13af533';
      const {stableStringify} = await import('@lindemannrock/pcw-kernel');
      const {digestBytes} = await import('../src/distribution.mjs');
      const bytes = Buffer.from(stableStringify(legacy));
      const expected = digestBytes(bytes);
      try {
        await writeFile(record, bytes);
        await rejected(invoke('validate'), 'installation.package');
        await rejected(init(), 'installation.package');
        await rejected(update(), 'installation.expected-mismatch');
        assert.deepEqual(await readFile(record), bytes);
        legacy.package.version = '0.20.1';
        const altered = Buffer.from(stableStringify(legacy));
        await writeFile(record, altered);
        await rejected(invoke('update', '--expected', digestBytes(altered)), 'installation.package');
        assert.deepEqual(await readFile(record), altered);
        await writeFile(record, bytes);
        const result = JSON.parse((await invoke('update', '--expected', expected)).stdout).result;
        assert.equal(result.previousInstallationDigest, expected);
        await unchanged();
      } finally { await writeFile(record, oldRecord); }
    });

    await t.test('verifies a registry pin offline against the cached archive bytes', async () => {
      const projectPath = join(consumer, 'package.json');
      const lockPath = join(consumer, 'package-lock.json');
      const projectBytes = await readFile(projectPath);
      const lockBytes = await readFile(lockPath);
      const name = '@lindemannrock/pcw';
      const project = JSON.parse(projectBytes);
      const lock = JSON.parse(lockBytes);
      project.devDependencies[name] = a.version;
      lock.packages[''].devDependencies[name] = a.version;
      lock.packages['node_modules/' + name].resolved = 'https://registry.example.invalid/cli.tgz';
      // The offline file install populated this same content-addressed npm cache.
      const hex = Buffer.from(a.integrity.slice(7), 'base64').toString('hex');
      const cached = join(env.npm_config_cache, '_cacache/content-v2/sha512', hex.slice(0, 2), hex.slice(2, 4), hex.slice(4));
      const saved = join(root, 'saved-cache-entry');
      try {
        await writeFile(projectPath, JSON.stringify(project));
        await writeFile(lockPath, JSON.stringify(lock));
        const pinned = JSON.parse((await update()).stdout).result;
        assert.equal(pinned.packageIntegrity, a.integrity);
        assert.equal(JSON.parse((await invoke('validate')).stdout).result.installationDigest, pinned.installationDigest);
        await rename(cached, saved);
        await rejected(invoke('validate'), 'installation.archive-unavailable');
        await writeFile(cached, 'different archive');
        await rejected(invoke('validate'), 'installation.archive-integrity');
      } finally {
        await writeFile(projectPath, projectBytes);
        await writeFile(lockPath, lockBytes);
        await writeFile(record, oldRecord);
        if (await lstat(saved).catch(() => null)) await rename(saved, cached);
      }
    });

    await t.test('binds the lock-selected archive to the installed manifest before profile migration', async () => {
      await execFileAsync('tar', ['-xzf', a.archivePath, '-C', root]);
      const staging = join(root, 'package');
      const path = join(staging, 'profiles/generic-repository.json');
      const changed = {...JSON.parse(await readFile(path)), displayName: 'Alternate profile'};
      await writeFile(path, JSON.stringify(changed));
      const manifestPath = join(staging, 'distribution/manifest.json');
      const manifest = JSON.parse(await readFile(manifestPath));
      manifest.profiles[0].digest = computeProfileDigest(changed);
      manifest.content.digest = await computeDistributionContentDigest(staging);
      await writeFile(manifestPath, JSON.stringify(manifest));
      await npm(['pack', '--ignore-scripts', '--pack-destination', root], staging);
      await rename(join(root, a.filename), join(consumer, 'alternate.tgz'));
      await npm([...install, '--package-lock-only', './alternate.tgz']);
      try {
        await freshInit('installation.archive-manifest');
        await rejected(invoke('validate'), 'installation.archive-manifest');
        await rejected(update(), 'installation.archive-manifest');
        await unchanged();
        await npm(['ci', '--offline', '--ignore-scripts']);
        await rejected(update(), 'installation.profile-migration-required');
        await unchanged();
      } finally {
        await npm([...install, './' + a.filename]);
        await npm(['ci', '--offline', '--ignore-scripts']);
      }
    });

    const bins = join(consumer, 'node_modules/@lindemannrock/pcw/node_modules/.bin');
    await mkdir(bins, {recursive: true});
    assert.deepEqual(await readdir(bins), []);
    for (const name of ['extra', 'pcw']) {
      await t.test('rejects an unexpected nested bin entry ' + name, async () => {
        const item = join(bins, name);
        if (name === 'extra') await writeFile(item, 'extra');
        else await symlink('../@lindemannrock/pcw-orchestrator/src/cli.mjs', item);
        try { await rejected(invoke('validate'), 'installation.bin-entry'); }
        finally { await unlink(item); }
      });
    }

    await t.test('preserves a pre-existing update lock', async () => {
      const lock = join(consumer, '.pcw/.installation-update.lock');
      await writeFile(lock, 'existing lock bytes');
      try {
        await rejected(update(), 'installation.update-busy');
        assert.equal(await readFile(lock, 'utf8'), 'existing lock bytes');
        await unchanged();
      } finally { await unlink(lock); }
    });

    const upgrade = await buildStandaloneArchive({outputDirectory: consumer, packageVersion: nextPatch(a.version)});
    await npm([...install, './' + upgrade.filename]);
    await t.test('preserves an occupied temporary pathname on update failure', async () => {
      // exec preserves the shell PID, making the collision independent of scheduling.
      const command = 'file=".pcw/.installation.$$.tmp"; printf "%s" "pre-existing bytes" > "$file"; echo "$file" > "$1"; shift; exec "$@"';
      const marker = join(root, 'collision-path');
      await rejected(execFileAsync('sh', ['-c', command, 'fixture', marker, pcw, 'installation', 'update',
        '--project', consumer, '--expected', accepted.installationDigest, '--json'], {cwd: consumer, encoding: 'utf8'}), 'installation.update-failed');
      const occupied = join(consumer, (await readFile(marker, 'utf8')).trim());
      assert.deepEqual(await readFile(occupied), Buffer.from('pre-existing bytes'));
      await unchanged();
    });
    await t.test('allows exactly one simultaneous update of the previous identity', async () => {
      // Enlarge the final rename window without changing any filesystem result.
      const preload = join(root, 'slow-rename.mjs');
      await writeFile(preload, `import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {setTimeout} from 'node:timers/promises';
const rename = fs.rename;
fs.rename = async (...args) => { await setTimeout(500); return rename(...args); };
syncBuiltinESMExports();
`);
      const results = await Promise.allSettled(Array.from({length: 6}, () => execFileAsync(pcw,
        ['installation', 'update', '--expected', accepted.installationDigest, '--project', consumer, '--json'],
        {env: {...env, NODE_OPTIONS: '--import=' + JSON.stringify(preload)}, encoding: 'utf8'})));
      const advanced = results.filter(({status}) => status === 'fulfilled').map(({value}) => JSON.parse(value.stdout).result);
      assert.equal(advanced.length, 1);
      assert.equal(advanced[0].previousInstallationDigest, accepted.installationDigest);
      assert.equal(advanced[0].packageIntegrity, upgrade.integrity);
      for (const {status, reason} of results) {
        if (status === 'rejected') {
          assert.equal(reason.code, 2);
          assert.ok(['installation.update-busy', 'installation.expected-mismatch'].includes(JSON.parse(reason.stdout).error.code));
        }
      }
      assert.equal(JSON.parse((await invoke('validate')).stdout).result.installationDigest, advanced[0].installationDigest);
      assert.deepEqual(await readFile(profile), oldProfile);
    });
  } finally { await rm(root, {recursive: true, force: true}); }
});
