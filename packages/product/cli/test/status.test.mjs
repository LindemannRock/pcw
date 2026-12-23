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
  assert.deepEqual(Object.keys(manifest.exports).sort(), ['.', './contracts', './evaluation', './inspection', './tracking', './verification']);
  assert.deepEqual((await readdir(join(reader, 'src'))).sort(), [
    'constants.mjs', 'contracts.mjs', 'digests.mjs', 'durability.mjs', 'errors.mjs', 'evaluation.mjs',
    'import-v1.mjs', 'index.mjs', 'initialization.mjs', 'inspection.mjs', 'path-safety.mjs', 'review.mjs', 'safe-read.mjs',
    'store-read.mjs', 'tracking.mjs', 'verification.mjs', 'write-operation.mjs',
  ]);
  const git = async (cwd, ...args) => (await exec('git', args, {cwd})).stdout.trim();
  async function commit(cwd, path, content) {
    await writeFile(join(cwd, path), content);
    await git(cwd, 'add', path);
    await git(cwd, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture');
    return git(cwd, 'rev-parse', 'HEAD');
  }
  const invoke = (...args) => exec(pcw, ['suite', ...args, '--json'], {cwd: project});
  async function suite(...args) {
    const {stdout, stderr} = await invoke(...args);
    assert.equal(stderr, '');
    assert.ok(!stdout.includes(root));
    return JSON.parse(stdout).result;
  }
  const rejected = code => e => e.stderr === '' && JSON.parse(e.stdout).error.code === code;
  const setup = ['init', '--store', storePath, '--id', 'example', '--target', base];
  const observeArgs = (id, path, checkpoint) => ['observe', '--store', storePath, '--id', 'example',
    '--target', path, '--name', id, '--expected', checkpoint];
  async function observe(id, path, revision, from = revision) {
    const {digest} = await createStoredSuiteCheckpoint({storePath});
    const args = observeArgs(id, path, digest);
    const before = await inventory(storePath);
    const preview = await suite(...args);
    assert.equal(preview.status, 'preview');
    assert.equal(preview.head, revision);
    assert.equal(preview.from, from);
    assert.deepEqual(await inventory(storePath), before);
    const receipt = await suite(...args, '--apply', preview.previewDigest);
    assert.equal(receipt.status, 'recorded');
    assert.equal(receipt.checkpointDigest, (await createStoredSuiteCheckpoint({storePath})).digest);
    return receipt.resultSnapshot;
  }
  for (const path of [base, project]) await git(path, 'init', '-q');
  const first = await commit(base, 'shared.js', 'export const value = 1;');
  await git(project, 'add', '.gitignore', 'package.json', 'package-lock.json');
  const app = await commit(project, 'app.js', 'export default 1;');
  const initialPlan = await suite(...setup);
  assert.equal(initialPlan.status, 'preview');
  await assert.rejects(invoke(...setup, '--apply', 'wrong'), rejected('suite.preview-mismatch'));
  await assert.rejects(invoke(...setup, '--id', 'other'), rejected('suite.duplicate-flag'));
  for (const path of [base, join(base, '..records'), root]) {
    await assert.rejects(invoke('init', '--store', path, '--target', base, '--id', 'example'), rejected('suite.paths-unsafe'));
  }
  assert.ok(!(await readdir(root)).includes('suite'));
  const created = await suite(...setup, '--apply', initialPlan.previewDigest);
  assert.equal(created.checkpointDigest, (await createStoredSuiteCheckpoint({storePath})).digest);
  await assert.rejects(invoke(...setup), rejected('suite.store-exists'));
  const argsBase = observeArgs('base', base, created.checkpointDigest);
  const pending = await suite(...argsBase);
  await assert.rejects(invoke(...observeArgs('changed', base, created.checkpointDigest),
    '--apply', pending.previewDigest), rejected('suite.preview-mismatch'));
  const outcomes = await Promise.allSettled(Array.from({length: 3}, () =>
    suite(...argsBase, '--apply', pending.previewDigest)));
  const winners = outcomes.filter(row => row.status === 'fulfilled');
  assert.equal(winners.length, 1);
  assert.equal(winners[0].value.status, 'recorded');
  const baseSnapshot = winners[0].value.resultSnapshot;
  const checkpoint = winners[0].value.checkpointDigest;
  assert.equal(checkpoint, (await createStoredSuiteCheckpoint({storePath})).digest);
  await assert.rejects(invoke(...argsBase, '--apply', pending.previewDigest), rejected('store.checkpoint-mismatch'));
  const same = await suite(...observeArgs('base', base, checkpoint));
  assert.equal(same.status, 'unchanged');
  assert.equal(same.checkpointDigest, checkpoint);
  assert.equal((await readdir(join(storePath, 'ledger'))).length, 1);
  const snapshot = await observe('consumer', project, app);
  const identity = {targetId: 'consumer', workflowId: 'review', claimId: 'behavior'};
  const dependencies = [
      {targetId: 'base', sourceSnapshot: baseSnapshot, selectors: [{kind: 'path', value: 'shared.js'}]},
      {targetId: 'consumer', sourceSnapshot: snapshot, selectors: [{kind: 'path', value: 'app.js'}, {kind: 'path', value: 'z\u202e\u2028\u009b.js'}]},
  ];
  const runs = join(root, 'runs');
  const hash = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
  const json = async (...args) => JSON.parse((await exec(pcw, [...args, '--json'], {cwd: project})).stdout).result;
  const privateFile = async (name, obj) => {
    const path = join(root, name);
    await writeFile(path, JSON.stringify(obj), {mode: 0o600});
    return path;
  };
  const profile = join(reader, '../../../profiles/generic-repository.json');
  const profileInfo = await json('profile', 'validate', '--profile', profile);
  const scope = {storeId: 'example', ...identity, implementer: 'writer', reviewer: 'verifier', dependencies};
  const scopePath = await privateFile('scope.json', scope);
  const authority = await privateFile('authority.json', {
    format: 'proof-carrying-workflows.run-authority', version: '1', id: 'approved',
    profileId: profileInfo.id, profileDigest: profileInfo.digest, workflowId: 'review', baselineSnapshot: snapshot,
    domainAuthorityDigest: hash(await readFile(scopePath)),
  });
  const {runId} = await json('run', 'start', '--profile', profile, '--target', project, '--workflow', 'review',
    '--authority', authority, '--store', runs);
  const run = ['--store', runs, '--run', runId];
  await json('run', 'begin', ...run, '--implementer', 'writer');
  await json('run', 'submit', ...run, '--implementer', 'writer', '--result', await privateFile('result', {tests: 'passed'}));
  const validation = [...run, '--decision', 'valid', '--report', await privateFile('report', {verified: 'behavior'})];
  await assert.rejects(json('run', 'validate', ...validation, '--validator', 'writer'), {code: 3});
  await json('run', 'validate', ...validation, '--validator', 'verifier');
  const {run: history} = await json('status', ...run);
  const inputArgs = async (operation, input) => {
    const path = await privateFile(operation + '.json', input);
    return [operation, '--store', storePath, '--id', 'example', '--expected', input.checkpointDigest,
      '--input', path, '--approved', hash(await readFile(path)),
      ...(operation === 'import' ? ['--runs', runs] : ['--scope', scopePath])];
  };
  const mapping = {storeId: 'example', checkpointDigest: (await createStoredSuiteCheckpoint({storePath})).digest,
    mapping: {format: 'proof-carrying-workflows.orchestrator-v1-import-authority', version: '2', id: 'mapping',
      sourceRunId: runId, sourceHeadDigest: history.headEventDigest, targetId: identity.targetId, targetSnapshot: snapshot}};
  const copy = await inputArgs('import', mapping);
  const copyPreview = await suite(...copy);
  const receipt = await suite(...copy, '--apply', copyPreview.previewDigest);
  const decision = {storeId: 'example', checkpointDigest: receipt.checkpointDigest, decision: 'accept-behavior',
    ...identity, runId, headDigest: history.headEventDigest, reviewer: 'verifier', resultDigest: history.resultDigest,
    reportDigest: history.reportDigest, authorityDigest: history.authorityDigest, dependencies, previousClaimDigest: null};
  const unclaimed = await inventory(storePath);
  for (const [mutation, code] of [
    [{decision: 'tests-passed'}, 'review.acceptance-required'],
    [{reviewer: 'writer'}, 'review.binding-mismatch'],
    [{resultDigest: hash('changed')}, 'review.binding-mismatch'],
    [{reportDigest: hash('changed')}, 'review.binding-mismatch'],
    [{dependencies: dependencies.slice(1)}, 'review.scope-mismatch'],
    [{claimId: 'other'}, 'review.scope-mismatch'],
    [{previousClaimDigest: hash('old')}, 'review.previous-mismatch'],
  ]) {
    await assert.rejects(invoke(...await inputArgs('claim', {...decision, ...mutation})), rejected(code));
  }
  const claimArgs = await inputArgs('claim', decision);
  const preview = await suite(...claimArgs);
  assert.equal(preview.validator, 'verifier');
  assert.equal(preview.claim.basis.supportingRun.runId, runId);
  await privateFile('claim.json', {...decision, decision: 'rejected'});
  await assert.rejects(invoke(...claimArgs, '--apply', preview.previewDigest), rejected('review.digest-mismatch'));
  await privateFile('claim.json', decision);
  assert.deepEqual(await inventory(storePath), unclaimed);
  const accepted = await suite(...claimArgs, '--apply', preview.previewDigest);
  assert.equal(accepted.checkpointDigest, (await createStoredSuiteCheckpoint({storePath})).digest);
  await assert.rejects(invoke(...claimArgs, '--apply', preview.previewDigest), rejected('store.checkpoint-mismatch'));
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
  await assert.rejects(invoke(...observeArgs('base', base, (await createStoredSuiteCheckpoint({storePath})).digest)),
    rejected('suite.dirty-target'));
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
  assert.equal(result.details[0].basis.evidence[0].id, 'report');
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
