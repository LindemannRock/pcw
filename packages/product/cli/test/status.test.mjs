/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';
import {createStoredSuiteCheckpoint} from '@proof-carrying-workflows/suite-store/inspection';
import {observeCommittedTransition} from '@proof-carrying-workflows/suite-store/observation';
import {initializeSuiteStore, registerSuiteTransition, registerSuiteClaim} from '@proof-carrying-workflows/suite-store/store';
import {buildStandaloneArchive} from '../scripts/build.mjs';

const exec = promisify(execFile);
async function inventory(root) {
  const files = await readdir(root, {recursive: true, withFileTypes: true});
  return Promise.all(files.filter(file => file.isFile()).map(async file => {
    const path = join(file.parentPath, file.name);
    return [path, createHash('sha256').update(await readFile(path)).digest('hex')];
  }));
}

test('installed status evaluates only retained observations and rejects stale checkpoint inputs', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-status-')));
  t.after(() => rm(root, {recursive: true, force: true}));
  const project = join(root, 'project');
  const base = join(root, 'base');
  const storePath = join(root, 'suite');
  const file = join(root, 'required.json');
  const archive = await buildStandaloneArchive({outputDirectory: root});
  await mkdir(project);
  await mkdir(base);
  await writeFile(join(project, 'package.json'), '{"private":true}');
  await writeFile(join(project, '.gitignore'), 'node_modules/\n');
  await exec('npm', ['install', '--save-dev', '--offline', '--ignore-scripts', archive.archivePath],
    {cwd: project, env: {...process.env, npm_config_cache: join(root, 'cache')}});
  const pcw = join(project, 'node_modules/.bin/pcw');
  await t.test('a new user can discover and try the evaluator offline without creating project state', async () => {
    const empty = join(root, 'empty');
    await mkdir(empty);
    const invoke = (...args) => exec(pcw, args, {cwd: empty});
    for (const flag of ['--help', '-h', 'help']) assert.match((await invoke(flag)).stdout, /pcw demo/);
    assert.match((await invoke('status', '--help')).stdout, /No live checkout/);
    const human = (await invoke('demo')).stdout;
    assert.match(human, /synthetic data/);
    assert.match(human, /README.md → consumer review: current/);
    assert.match(human, /src\/shared.mjs → consumer review: invalidated/);
    const {stdout, stderr} = await invoke('demo', '--json');
    assert.equal(stderr, '');
    assert.equal((await invoke('demo', '--json')).stdout, stdout);
    const {result} = JSON.parse(stdout);
    assert.equal(result.synthetic, true);
    assert.equal(result.liveTargets, 'unchecked');
    assert.deepEqual(result.steps.map(row => row.status), ['current', 'invalidated']);
    assert.deepEqual(result.steps[0].invalidations, []);
    const [cause] = result.steps[1].invalidations;
    assert.equal(cause.relationship, 'cross-target');
    assert.equal(cause.targetId, 'base');
    assert.equal(cause.path, 'src/shared.mjs');
    for (const args of [['--store', 'other'], ['--strict'], ['--json']]) {
      await assert.rejects(invoke('demo', '--json', ...args), e => e.code === 2 &&
        e.stderr === '' && JSON.parse(e.stdout).error.code === 'demo.usage');
    }
    assert.deepEqual(await readdir(empty), []);
  });
  const reader = join(project, 'node_modules/@lindemannrock/pcw/node_modules/@proof-carrying-workflows/suite-store');
  const manifest = JSON.parse(await readFile(join(reader, 'package.json')));
  assert.deepEqual(Object.keys(manifest.exports).sort(), ['.', './contracts', './evaluation', './inspection', './verification']);
  assert.deepEqual((await readdir(join(reader, 'src'))).sort(), [
    'constants.mjs', 'contracts.mjs', 'digests.mjs', 'errors.mjs', 'evaluation.mjs',
    'index.mjs', 'inspection.mjs', 'safe-read.mjs', 'store-read.mjs', 'verification.mjs',
  ]);
  const git = async (cwd, ...args) => (await exec('git', args, {cwd})).stdout.trim();
  async function commit(cwd, path, content) {
    await writeFile(join(cwd, path), content);
    await git(cwd, 'add', path);
    await git(cwd, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture');
    return git(cwd, 'rev-parse', 'HEAD');
  }
  async function observe(targetId, repositoryPath, resultRevision, baselineRevision = resultRevision) {
    const transition = await observeCommittedTransition({targetId, repositoryPath, resultRevision, baselineRevision});
    await registerSuiteTransition({storePath, transition});
    return transition.capture.repositoryState.resultSnapshot;
  }
  await initializeSuiteStore({storePath, storeId: 'example', targetPaths: [project, base]});
  for (const path of [base, project]) await git(path, 'init', '-q');
  const first = await commit(base, 'shared.js', 'export const value = 1;');
  const baseSnapshot = await observe('base', base, first);
  const snapshot = await observe('consumer', project, await commit(project, 'app.js', 'export default 1;'));
  const identity = {targetId: 'consumer', workflowId: 'review', claimId: 'behavior'};
  const digest = 'sha256:' + 'a'.repeat(64);
  await registerSuiteClaim({storePath, claim: {
    format: 'proof-carrying-workflows.suite-claim', version: '2', state: 'current',
    subject: {targetId: identity.targetId, snapshot}, workflowId: identity.workflowId, claimId: identity.claimId,
    basis: {authorityDigest: digest, recordInputs: [{id: 'input', digest}], evidence: [{id: 'test', digest}], supportingRun: null},
    dependencies: [
      {targetId: 'base', sourceSnapshot: baseSnapshot, selectors: [{kind: 'path', value: 'shared.js'}]},
      {targetId: 'consumer', sourceSnapshot: snapshot, selectors: [{kind: 'path', value: 'app.js'}, {kind: 'path', value: 'z\u202e\u2028\u009b.js'}]},
    ], previousClaimDigest: null,
  }});
  async function retain(expectations = [identity]) {
    const checkpoint = await createStoredSuiteCheckpoint({storePath});
    await writeFile(file, JSON.stringify({
      format: 'proof-carrying-workflows.suite-expectation-set', version: '2', expectationSetId: 'required',
      checkpointDigest: checkpoint.digest, expectations,
    }), {mode: 0o600});
  }
  const args = ['status', '--store', storePath, '--expectations', file];
  const status = (...extra) => exec(pcw, [...args, ...extra], {cwd: project});
  const report = async (...extra) => JSON.parse((await status('--json', ...extra)).stdout).result;
  await retain();
  const before = await inventory(storePath);
  const initial = await report('--strict');
  assert.equal(initial.evaluation.status, 'current');
  assert.equal(initial.details[0].dependencies[1].selectors[1].value, 'z\u202e\u2028\u009b.js');
  const display = (await status()).stdout;
  assert.ok(display.includes('z\\u{202e}\\u{2028}\\u{9b}.js'));
  assert.doesNotMatch(display, /[\u202e\u2028\u009b]/u);
  assert.equal(initial.liveTargets, 'unchecked');
  await writeFile(join(base, 'shared.js'), 'dirty');
  assert.deepEqual(await report(), initial);
  assert.deepEqual(await inventory(storePath), before);
  await writeFile(join(base, 'shared.js'), 'export const value = 1;');
  const second = await commit(base, 'README.md', 'unrelated');
  await observe('base', base, second, first);
  await assert.rejects(status('--json'), e => e.code === 4 && JSON.parse(e.stdout).error.code === 'evaluation.checkpoint-mismatch');
  await retain();
  assert.equal((await report('--strict')).evaluation.status, 'current');
  const third = await commit(base, 'shared.js', 'export const value = 0;');
  const observed = await observe('base', base, third, second);
  await retain([identity, {...identity, claimId: 'missing'}]);
  const final = await inventory(storePath);
  const result = await report();
  const [changed, missing] = result.evaluation.results;
  assert.equal(changed.status, 'invalidated');
  assert.equal(result.details[0].dependencies[0].observedSnapshot, observed);
  assert.equal(result.details[0].dependencies[0].selectors[0].value, 'shared.js');
  assert.equal(result.details[0].basis.evidence[0].id, 'test');
  assert.equal(result.details[1].basis, null);
  assert.equal(changed.invalidations[0].relationship, 'cross-target');
  assert.equal(changed.invalidations[0].path, 'shared.js');
  assert.equal(missing.status, 'missing');
  assert.match(result.nextAction, /consumer\/review\/behavior/);
  assert.match((await status()).stdout, /cross-target base modify "shared.js"/);
  await assert.rejects(status('--strict', '--json'), e => {
    assert.equal(e.code, 1);
    assert.deepEqual(JSON.parse(e.stdout).result, result);
    assert.equal(e.stderr, '');
    return true;
  });
  await assert.rejects(status('--run', 'other'), {code: 2});
  await assert.rejects(status('--strict', '--strict'), {code: 2});
  const valid = await readFile(file, 'utf8');
  for (const malformed of ['{', '{}', valid.replace('{', '{"expectations":[],'), valid.replace('required', 'bad name')]) {
    await writeFile(file, malformed);
    await assert.rejects(status('--json'), e => e.code === 2 && e.stderr === '' &&
      JSON.parse(e.stdout).error.code === 'contract.expectation-set' && !e.stdout.includes(root));
  }
  await writeFile(file, valid);
  await chmod(file, 0o644);
  await assert.rejects(status(), {code: 4});
  await rm(file);
  await symlink(join(storePath, 'manifest.json'), file);
  await assert.rejects(status(), {code: 4});
  assert.deepEqual(await inventory(storePath), final);
});
