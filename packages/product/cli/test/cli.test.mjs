/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, unlink, writeFile} from 'node:fs/promises';
import {computeProfileDigest} from '@proof-carrying-workflows/orchestrator/contracts';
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

test('guided setup offers writes only in the applicable installation state', () => {
  const ids = status => actions({status}).map(option => option.value);
  assert.equal(ids('not-initialized')[0], 'init');
  assert.equal(ids('valid')[0], 'status');
  assert.equal(ids('blocked')[0], 'doctor');
  for (const state of ['not-initialized', 'valid', 'blocked']) {
    assert.equal(ids(state).includes('start'), state === 'valid');
    assert.equal(ids(state).includes('init'), state === 'not-initialized');
  }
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
    '@proof-carrying-workflows/kernel': '0.1.0',
    '@proof-carrying-workflows/orchestrator': '0.1.0',
    '@proof-carrying-workflows/suite-store': '0.1.0',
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
    assert.deepEqual(archive.bundled, ['@proof-carrying-workflows/git-adapter', '@proof-carrying-workflows/kernel', '@proof-carrying-workflows/orchestrator', '@proof-carrying-workflows/suite-store']);
    assert.match(archive.distributionManifestDigest, /^sha256:[0-9a-f]{64}$/u);
    assert.match(archive.contentDigest, /^sha256:[0-9a-f]{64}$/u);

    await mkdir(join(consumer, '.pcw', 'vendor'), {recursive: true});
    const consumerArchive = join(consumer, '.pcw', 'vendor', archive.filename);
    const consumerUpgradeArchive = join(consumer, '.pcw', 'vendor', upgradeArchive.filename);
    await copyFile(archive.archivePath, consumerArchive);
    await copyFile(upgradeArchive.archivePath, consumerUpgradeArchive);
    await execFileAsync('npm', ['init', '--yes'], {cwd: consumer, encoding: 'utf8', env: {...process.env, npm_config_cache: cache, npm_config_update_notifier: 'false'}});
    await execFileAsync('npm', ['install', '--save-dev', '--ignore-scripts', '--offline', `./.pcw/vendor/${archive.filename}`], {cwd: consumer, encoding: 'utf8', env: {...process.env, npm_config_cache: cache, npm_config_update_notifier: 'false'}});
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
          select({message, options, initialValue}) {
            const choice = answers.shift();
            if (options.some(o => o.value === 'yes')) assert.equal(initialValue, 'back');
            assert.ok(options.some(o => o.value === choice), message + ' missing ' + choice);
            return choice;
          },
          text({message, validate}) {
            const answer = answers.shift();
            assert.equal(validate(answer), undefined, message);
            return answer;
          }};
        assert.equal(await guide(undefined, process, '', ui), 0);
        assert.deepEqual(answers, []);
        assert.equal(events.at(-1), 'Session closed.');
        console.log(events.join('\\n'));
      `;
      return (await execFileAsync(process.execPath, ['--input-type=module', '-e', script, JSON.stringify(answers)],
        {cwd: consumer})).stdout;
    };
    await session(['init', 'back', 'init', 'cancel', 'demo', 'done', 'exit']);
    await assert.rejects(lstat(join(consumer, '.pcw/installation.json')), {code: 'ENOENT'});
    const setup = await session(['init', 'yes', 'status', 'missing', 'back', 'discover', '.', 'home', 'exit']);
    assert.match(setup, /Project setup complete/);
    assert.match(setup, /Cannot inspect/);
    assert.match(setup, /Previous result/);
    assert.match(setup, /Direct dependency declarations/);
    assert.doesNotMatch(setup, /sha256:/);
    assert.match(await session(['doctor', '.', 'details', 'back', 'exit']), /installation digest: sha256:/);
    const abandoned = await session(['start', '.', 'unapproved', 'unused', 'back', 'another', 'cancel',
      'continue', 'unused', '/back', '/cancel', 'start', '/exit']);
    assert.match(abandoned, /Cancelled/);
    for (const name of ['unused', 'another']) await assert.rejects(lstat(join(consumer, name)), {code: 'ENOENT'});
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
    assert.match((await execFileAsync(pcw, [])).stdout, /target compare/);
    for (const topic of ['demo', 'status']) {
      for (const args of [['help', topic], [topic, '-h'], [topic, '--help']]) {
        assert.ok((await execFileAsync(pcw, args)).stdout.includes('Usage: pcw ' + topic));
      }
    }
    const compareArgs = ['target', 'compare', '--target', consumer, '--expected', snapshot.snapshot];
    assert.match((await execFileAsync(pcw, compareArgs)).stdout, /Comparison: matches. No claims verified/);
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
    const initial = await handoff();
    assert.equal(initial.handoff, undefined);
    const saved = 'pcw status --store "$RUNS" --run ' + started.runId + ' --expected-head ' + started.headEventDigest;
    assert.match(await session(['continue', store, saved, 'exit']), /Handoff: matched/);
    assert.match(await session(['continue', store, saved + ' --expected-writer other', 'details', 'back', 'exit']), /HOLD/);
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
      legacy.catalog.digest = 'sha256:d837ff630399573219569ea833f77d0390c721d627e4a99e524fb86a4539435a';
      legacy.profile.digest = 'sha256:fc73007bd03ff9088af4df481b57327e0881d0f38ab2a2dfb50d3b5fc13af533';
      const {stableStringify} = await import('@proof-carrying-workflows/kernel');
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
    await t.test('rejects an extra ordinary file in nested .bin', async () => {
      const extra = join(bins, 'extra');
      await writeFile(extra, 'extra');
      try { await rejected(invoke('validate'), 'installation.bin-entry'); }
      finally { await unlink(extra); }
    });
    await t.test('rejects an incorrect destination for a nested executable', async () => {
      const bin = join(bins, 'pcw');
      await rename(bin, join(root, 'saved-bin'));
      try {
        await symlink('../@proof-carrying-workflows/kernel/src/cli.mjs', bin);
        await rejected(invoke('validate'), 'installation.bin-entry');
      } finally {
        await unlink(bin);
        await rename(join(root, 'saved-bin'), bin);
      }
    });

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
