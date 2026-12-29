/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {chmod, copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';
import {createStoredSuiteCheckpoint} from '@lindemannrock/pcw-suite-store/inspection';
import {shopDemo} from '../src/guided.mjs';
import {shopReview} from '../src/demo.mjs';
import {buildStandaloneArchive} from '../scripts/build.mjs';

const exec = promisify(execFile);
async function inventory(root) {
  const files = await readdir(root, {recursive: true, withFileTypes: true});
  return Promise.all(files.filter(file => file.isFile()).map(async file => {
    const path = join(file.parentPath, file.name);
    return [path, createHash('sha256').update(await readFile(path)).digest('hex')];
  }));
}

test('guided demo renders both results with the shipped terminal helpers and exits', async () => {
  const choices = ['src/rate.js', 'README.md', 'done'];
  assert.equal(await shopDemo(async ({options}) => {
    const choice = choices.shift();
    assert.ok(options.some(option => option.value === choice));
    return choice;
  }), 0);
  assert.equal(choices.length, 0);
});

test('each shop experiment evaluates a fresh review and only the two tax consumers need a recheck', () => {
  const [checkout, receipt, search] = shopReview('src/rate.js');
  for (const row of [checkout, receipt]) {
    assert.equal(row.status, 'invalidated');
    assert.equal(row.invalidations[0].relationship, 'cross-target');
    assert.equal(row.invalidations[0].path, 'src/rate.js');
  }
  assert.equal(search.status, 'current');
  assert.deepEqual(shopReview('README.md').map(row => row.status), ['current', 'current', 'current']);
  assert.deepEqual(shopReview('src/rate.js'), [checkout, receipt, search]);
});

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
    const basic = (await invoke('status', '--help')).stdout;
    assert.match(basic, /pcw help status advanced/);
    assert.doesNotMatch(basic, /--store|--strict|--live|--expected/);
    for (const label of ['Matched', 'Recheck', 'On hold', 'Unchecked']) assert.ok(basic.includes(label));
    const advanced = (await invoke('help', 'status', 'advanced')).stdout;
    assert.match(advanced, /No live checkout/);
    assert.match(advanced, /can pass --strict without live/);
    assert.equal((await invoke('status', 'advanced', '--help')).stdout, advanced);
    await assert.rejects(invoke('status', '--strict'), e => e.code === 2 && e.stderr.includes('pcw help status advanced'));
    await assert.rejects(invoke('status', '--typo'), e => e.code === 2 && e.stderr.includes('pcw help status'));
    await assert.rejects(invoke('help', 'status', 'typo'), e => e.code === 2 && e.stderr.includes('pcw help all'));
    for (const topic of ['work', 'request', 'suite', 'draft']) {
      assert.ok((await invoke('help', topic)).stdout.includes('pcw help ' + topic + ' advanced'));
      assert.match((await invoke('help', topic, 'advanced')).stdout, /Usage:/);
    }
    for (const [group, action] of [['profile', 'validate'], ['installation', 'init'], ['target', 'compare'],
      ['run', 'validate'], ['suite', 'claim'], ['draft', 'authority']]) {
      for (const args of [[group, action, '--help'], ['help', group, action], [group, '-h']]) {
        assert.ok((await invoke(...args)).stdout.includes('pcw ' + group + ' ' + action));
      }
    }
    const human = (await invoke('demo')).stdout;
    assert.match(human, /synthetic data/);
    const [guide, rate] = human.split('The tax rate changes');
    assert.match(guide, /README.md/);
    assert.equal(guide.match(/Matched/g).length, 3);
    assert.match(rate, /Recheck +Checkout total/);
    assert.match(rate, /Recheck +Receipt total/);
    assert.match(rate, /Matched +Product search/);
    assert.match(rate, /No shop tests ran/);
    assert.match(rate, /\$21\.20/);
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
  const reader = join(project, 'node_modules/@lindemannrock/pcw/node_modules/@lindemannrock/pcw-suite-store');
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
  let lastCheckpoint;
  async function observe(id, path, revision, from = revision) {
    const args = observeArgs(id, path, lastCheckpoint);
    const before = await inventory(storePath);
    const preview = await suite(...args);
    assert.equal(preview.status, 'preview');
    assert.equal(preview.head, revision);
    assert.equal(preview.from, from);
    assert.deepEqual(await inventory(storePath), before);
    const receipt = await suite(...args, '--apply', preview.previewDigest);
    assert.equal(receipt.status, 'recorded');
    assert.equal(receipt.checkpointDigest, (await createStoredSuiteCheckpoint({storePath})).digest);
    lastCheckpoint = receipt.checkpointDigest;
    return receipt.resultSnapshot;
  }
  for (const path of [base, project]) await git(path, 'init', '-q');
  await writeFile(join(base, 'composer.json'), '{"name":"fixture/shared"}');
  await writeFile(join(project, 'composer.json'), '{"require":{"fixture/shared":"*"}}');
  for (const dir of [base, project]) await git(dir, 'add', 'composer.json');
  const first = await commit(base, 'shared.js', 'export const value = 1;');
  await git(project, 'add', '.gitignore', 'package.json', 'package-lock.json');
  const odd = 'z\u202e\u2028\u009b.js';
  await writeFile(join(project, odd), 'export default 2;');
  await git(project, 'add', odd);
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
  lastCheckpoint = checkpoint;
  const snapshot = await observe('consumer', project, app);
  const {checkLive, certificateImpact} = await import('../src/status-cli.mjs');
  const details = ['app.js', 'App.js', 'src/**'].map(value => ({
    targetId: 'consumer', dependencies: [{targetId: 'consumer', selectors: [{kind: value.includes('*') ? 'pattern' : 'path', value}]}],
  }));
  const liveRows = await checkLive(new Map([['consumer', project]]), details,
    {targetHeads: new Map([['consumer', {snapshot}]])});
  const impact = certificateImpact({results: details.map((row, i) => ({
    targetId: row.targetId, workflowId: 'review', claimId: 'A' + i, status: 'current', invalidations: [],
  }))}, details, liveRows);
  assert.deepEqual(impact.areas.map(row => row.status), ['matched', 'hold', 'hold']);
  assert.equal(impact.areas[1].blockers[0].reason, 'selector-unmatched');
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
  async function review(reviewId, identity, dependencies, priorCheckpoint, previousClaimDigest = null) {
    const scope = {storeId: 'example', ...identity, implementer: 'writer', reviewer: 'verifier', dependencies};
    const scopePath = await privateFile(reviewId + '-scope.json', scope);
    const authority = await privateFile('authority.json', {
      format: 'proof-carrying-workflows.run-authority', version: '1', id: reviewId,
      profileId: profileInfo.id, profileDigest: profileInfo.digest, workflowId: 'review', baselineSnapshot: snapshot,
      domainAuthorityDigest: hash(await readFile(scopePath)),
    });
    const draft = async (kind, checkpoint, ...extra) => JSON.parse((await exec(pcw, ['draft', kind, '--scope', scopePath,
      '--approved', hash(await readFile(scopePath)), '--store', storePath, '--expected', checkpoint, ...extra], {cwd: project})).stdout);
    const prepared = await draft('authority', priorCheckpoint, '--profile', profile, '--id', reviewId);
    assert.deepEqual(prepared, {approval: 'pending', ...JSON.parse(await readFile(authority))});
    await assert.rejects(json('run', 'start', '--profile', profile, '--target', project, '--workflow', 'review',
      '--authority', await privateFile('pending.json', prepared), '--store', runs), e => e.stdout.includes('authority.invalid'));
    const {runId} = await json('run', 'start', '--profile', profile, '--target', project, '--workflow', 'review',
      '--authority', authority, '--store', runs);
    const run = ['--store', runs, '--run', runId];
    const source = ['--runs', runs, '--run', runId];
    await assert.rejects(draft('mapping', priorCheckpoint, ...source), /draft.run-not-validated/);
    await json('run', 'begin', ...run, '--implementer', 'writer');
    await json('run', 'submit', ...run, '--implementer', 'writer', '--result', await privateFile('result', {tests: 'passed', reviewId}));
    const validation = [...run, '--decision', 'valid', '--report', await privateFile('report', {verified: identity.claimId, reviewId})];
    await assert.rejects(json('run', 'validate', ...validation, '--validator', 'writer'), {code: 3});
    await json('run', 'validate', ...validation, '--validator', 'verifier');
    const {run: history} = await json('status', ...run);
    const inputArgs = async (operation, input) => {
      const path = await privateFile(operation + '.json', input);
      return [operation, '--store', storePath, '--id', 'example', '--expected', input.checkpointDigest,
        '--input', path, '--approved', hash(await readFile(path)),
        ...(operation === 'import' ? ['--runs', runs] : ['--scope', scopePath])];
    };
    const mapping = {storeId: 'example', checkpointDigest: priorCheckpoint,
      mapping: {format: 'proof-carrying-workflows.orchestrator-v1-import-authority', version: '2', id: reviewId,
        sourceRunId: runId, sourceHeadDigest: history.headEventDigest, targetId: identity.targetId, targetSnapshot: snapshot}};
    const pending = await draft('mapping', priorCheckpoint, ...source);
    assert.deepEqual(pending, {approval: 'pending', ...mapping, mapping: {...mapping.mapping, id: runId}});
    await assert.rejects(invoke(...await inputArgs('import', pending)), rejected('review.fields'));
    await assert.rejects(draft('acceptance', priorCheckpoint, ...source), /draft.import-required/);
    await privateFile(reviewId + '-scope.json', {...scope, claimId: 'different'});
    await assert.rejects(draft('mapping', priorCheckpoint, ...source), /run.scope-mismatch/);
    await privateFile(reviewId + '-scope.json', scope);
    const copy = await inputArgs('import', mapping);
    const copyPreview = await suite(...copy);
    const receipt = await suite(...copy, '--apply', copyPreview.previewDigest);
    const decision = {storeId: 'example', checkpointDigest: receipt.checkpointDigest, decision: 'accept-behavior',
      ...identity, runId, headDigest: history.headEventDigest, reviewer: 'verifier', resultDigest: history.resultDigest,
      reportDigest: history.reportDigest, authorityDigest: history.authorityDigest, dependencies, previousClaimDigest};
    await assert.rejects(draft('acceptance', priorCheckpoint, ...source), /draft.checkpoint-mismatch/);
    const proposed = await draft('acceptance', receipt.checkpointDigest, ...source);
    assert.deepEqual(proposed, {...decision, decision: 'pending'});
    await assert.rejects(invoke(...await inputArgs('claim', proposed)), rejected('review.acceptance-required'));
    const text = (await exec(pcw, ['status', ...run])).stdout;
    assert.ok(text.includes('--run ' + runId + ' --expected-head ' + history.headEventDigest + ' --expected-writer writer'));
    return {inputArgs, decision, runId};
  }
  const {inputArgs, decision, runId} = await review('approved', identity, dependencies, lastCheckpoint);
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
  const missingIdentity = {...identity, claimId: 'missing'};
  const control = {...identity, claimId: 'local'};
  const obligations = {expectationSetId: 'required', expectations: [identity, control, missingIdentity]};
  const requirements = await privateFile('requirements.json', obligations);
  const approved = hash(await readFile(requirements));
  const query = digest => ['status', '--store', storePath, '--requirements', requirements,
    '--approved', approved, '--expected', digest];
  const evaluate = digest => json(...query(digest));
  const initialQuery = query(accepted.checkpointDigest);
  await t.test('project status discovers only a privately connected suite and preserves explicit verification', async () => {
    const workspace = join(root, 'workspace');
    const home = join(root, 'private');
    const client = join(root, 'client-discovery');
    await mkdir(home, {mode: 0o700});
    await mkdir(workspace);
    await mkdir(client);
    await writeFile(join(client, 'package.json'), '{"private":true}');
    await copyFile(archive.archivePath, join(client, archive.filename));
    await exec('npm', ['install', '--offline', '--ignore-scripts', '--save-dev', '--save-exact', './' + archive.filename],
      {cwd: client, env: {...process.env, npm_config_cache: join(root, 'cache')}});
    const cli = join(client, 'node_modules/.bin/pcw');
    const env = {...process.env, PCW_LOCAL_DIR: home};
    await exec(cli, ['installation', 'init', '--project', '.', '--profile', 'generic-repository'], {cwd: client, env});
    await git(workspace, 'init', '-q');
    await mkdir(join(workspace, '.pcw'));
    const config = JSON.stringify({version: 1, suite: 'example', records: {root: '.internal'}});
    await commit(workspace, '.pcw/config.json', config);
    async function inspect(dir, code, command = 'status') {
      const result = await exec(cli, [command, '--target', dir, '--json'], {cwd: client, env}).catch(e => e);
      assert.equal(result.code ?? 0, code, result.stdout);
      assert.equal(result.stderr, '');
      assert.ok(!result.stdout.includes(root));
      return JSON.parse(result.stdout).result;
    }
    const absent = await inspect(workspace, 1);
    assert.equal(absent.guidance.records.root, '.internal');
    assert.equal(absent.suite.reason, 'binding-missing');
    assert.equal(absent.claims, 'unchecked');
    assert.deepEqual(await readdir(home), []);
    const path = join(home, absent.suite.bindingFile);
    const pins = {version: 1, suite: 'example', store: storePath, requirements, approved,
      checkpoint: accepted.checkpointDigest, targets: {consumer: project, base}};
    const save = overrides => writeFile(path, JSON.stringify({...pins, ...overrides}), {mode: 0o600});
    await save({});
    const before = await inventory(root);
    const result = await inspect(workspace, 1);
    assert.equal(result.suite.status, 'hold');
    assert.equal(result.claims, 'not-current');
    assert.equal(result.suite.liveTargets, 'matched');
    assert.deepEqual(result.suite.evaluation, (await evaluate(accepted.checkpointDigest)).evaluation);
    assert.equal((await inspect(workspace, 0, 'doctor')).suite, undefined);
    assert.deepEqual(await inventory(root), before);
    const scoped = await privateFile('only-consumer.json', {expectationSetId: 'single', expectations: [identity]});
    await save({requirements: scoped, approved: hash(await readFile(scoped))});
    assert.equal((await inspect(workspace, 1)).suite.reason, 'outside-scope');
    await save({workspace: true, requirements: scoped, approved: hash(await readFile(scoped)), skipManifestReview: ['base']});
    const mixed = await inspect(workspace, 0);
    assert.deepEqual(mixed.suite.dependencyReview.skippedTargets, ['base']);
    assert.equal(mixed.suite.dependencyReview.reviews.length, 1);
    await save({workspace: true, requirements: scoped, approved: hash(await readFile(scoped))});
    const green = await inspect(workspace, 0);
    assert.equal(green.suite.status, 'current');
    const expanded = await exec(cli, ['status', '--target', workspace, '--details'], {cwd: client, env});
    assert.match(expanded.stdout, /Selected checkout not covered/);
    assert.match(expanded.stdout, /Matched:\n  consumer\/review\/behavior/);
    await assert.rejects(exec(cli, ['status', '--details', '--json'], {cwd: client, env}), {code: 2});
    await save({targets: {consumer: workspace, base}});
    assert.equal((await inspect(workspace, 1)).suite.reason, 'discover.no-manifest');
    await save({manifestReview: false, targets: {consumer: workspace, base}});
    const other = await inspect(workspace, 1);
    assert.equal(other.suite.dependencyReview.status, 'unchecked');
    assert.equal(other.suite.liveTargets, 'hold');
    assert.equal(other.suite.checks.find(row => row.targetId === 'consumer').status, 'changed');
    await save({requirements: scoped, approved: hash(await readFile(scoped))});
    const dirty = join(base, 'uncommitted.txt');
    await writeFile(dirty, 'pending');
    const held = await inspect(workspace, 1);
    assert.equal(held.claims, 'current');
    assert.equal(held.suite.liveTargets, 'hold');
    assert.equal(held.suite.status, 'hold');
    assert.deepEqual(held.suite.certificates.areas[0].blockers, [{targetId: 'base', reason: 'dirty'}]);
    assert.equal(held.suite.certificates.areas[0].status, 'hold');
    await rm(dirty);
    await save({});
    const clone = join(root, 'clone');
    await git(root, 'clone', '-q', '--no-local', workspace, clone);
    assert.equal((await inspect(clone, 1)).suite.reason, 'binding-missing');
    await save({checkpoint: hash('stale')});
    assert.equal((await inspect(workspace, 1)).suite.reason, 'evaluation.checkpoint-mismatch');
    await save({suite: 'unrelated'});
    assert.equal((await inspect(workspace, 1)).suite.reason, 'binding-unavailable');
    await save({});
    await chmod(path, 0o644);
    assert.equal((await inspect(workspace, 1)).suite.reason, 'binding-unavailable');
    await chmod(path, 0o600);
    await writeFile(join(workspace, '.pcw/config.json'), '{"version":1,"suite":"fake","suite":"example"}');
    assert.equal((await inspect(workspace, 1)).suite.reason, 'config-invalid');
    const missingGuide = JSON.stringify({version: 1, sources: {team: 'guides'}, workflows: {audit: 'team:audit'}});
    await writeFile(join(workspace, '.pcw/config.json'), missingGuide);
    const changed = await inspect(workspace, 1);
    assert.equal(changed.guidance.status, 'hold');
    assert.match(changed.nextAction, /uncommitted/);
    await commit(workspace, '.pcw/config.json', missingGuide);
    const idle = await inspect(workspace, 1);
    assert.equal(idle.nextAction, idle.guidance.nextAction);
  });
  const duplicate = JSON.stringify(obligations).replace('{', '{"expectations":[],');
  await writeFile(requirements, duplicate);
  await assert.rejects(json(...initialQuery.map(arg => arg === approved ? hash(duplicate) : arg)),
    rejected('contract.expectation-set'));
  await privateFile('requirements.json', obligations);
  const validateInput = async obj => {
    const path = await privateFile('bad-requirements.json', obj);
    return json('status', '--store', storePath, '--requirements', path, '--approved',
      hash(await readFile(path)), '--expected', accepted.checkpointDigest);
  };
  for (const obj of [{...obligations, checkpointDigest: accepted.checkpointDigest}, {...obligations, expectations: []},
    {...obligations, expectations: [identity, identity]}, {...obligations, expectations: [control, identity]}]) {
    await assert.rejects(validateInput(obj), rejected('contract.expectation-set'));
  }
  const requiredResult = await evaluate(accepted.checkpointDigest);
  assert.equal(requiredResult.requirementsDigest, approved);
  assert.deepEqual(requiredResult.evaluation.results.map(row => row.status), ['current', 'missing', 'missing']);
  assert.match((await exec(pcw, [...initialQuery, '--details'])).stdout, new RegExp('Requirements: ' + approved));
  await assert.rejects(json(...initialQuery, '--strict'), {code: 1});
  for (const args of [initialQuery.slice(0, -2), [...initialQuery, '--run', runId],
    [...initialQuery, '--expectations', file], ['status', '--store', storePath, '--run', runId, '--approved', approved]]) {
    await assert.rejects(json(...args), rejected('status.usage'));
  }
  await privateFile('requirements.json', {...obligations, expectations: [identity]});
  await assert.rejects(evaluate(accepted.checkpointDigest), rejected('requirements.digest-mismatch'));
  await privateFile('requirements.json', obligations);
  const local = await review('local', control, [dependencies[1]], accepted.checkpointDigest);
  const localArgs = await local.inputArgs('claim', local.decision);
  const localReceipt = await suite(...localArgs, '--apply', (await suite(...localArgs)).previewDigest);
  lastCheckpoint = localReceipt.checkpointDigest;
  const localResult = await evaluate(lastCheckpoint);
  assert.deepEqual(localResult.evaluation.results.map(row => row.status), ['current', 'current', 'missing']);
  async function retain(expectations = [identity]) {
    await writeFile(file, JSON.stringify({
      format: 'proof-carrying-workflows.suite-expectation-set', version: '2', expectationSetId: 'required',
      checkpointDigest: lastCheckpoint, expectations,
    }), {mode: 0o600});
  }
  const args = ['status', '--store', storePath, '--expectations', file];
  const status = (...extra) => exec(pcw, [...args, ...extra], {cwd: project});
  const report = async (...extra) => JSON.parse((await status('--json', ...extra)).stdout).result;
  await retain();
  const packages = ['--package', 'consumer=' + project, '--package', 'base=' + base];
  await t.test('scope warnings hold a green handoff without altering stored verdicts', async () => {
    const saved = await inventory(storePath);
    const clear = await report(...packages, '--strict');
    assert.equal(clear.dependencyReview.status, 'no-warnings');
    await retain([identity, control]);
    const plain = await report('--strict');
    assert.equal(plain.dependencyReview, undefined);
    const held = await report(...packages);
    assert.deepEqual(held.evaluation, plain.evaluation);
    assert.equal(held.evaluation.status, 'current');
    assert.equal(held.dependencyReview.status, 'hold');
    assert.deepEqual(held.certificates.areas.map(area => area.status), ['unchecked', 'hold']);
    assert.equal(held.certificates.areas[1].blockers[0].reason, 'dependency-warning');
    const [covered, gap] = held.dependencyReview.reviews;
    assert.deepEqual(covered.warnings, []);
    assert.deepEqual(gap.warnings, [{file: 'composer.json', field: 'require', name: 'fixture/shared',
      matches: ['base'], finding: 'possible-omission'}]);
    assert.match(held.nextAction, /consumer\/review\/local: HOLD/);
    assert.ok(!JSON.stringify(held).includes(root));
    await assert.rejects(status(...packages, '--strict'), e => e.code === 1 && e.stdout.includes('possible-omission'));
    await assert.rejects(report(...packages, '--strict'), e => e.code === 1 && JSON.parse(e.stdout).result.nextAction === held.nextAction);
    assert.deepEqual((await json(...query(lastCheckpoint), ...packages)).dependencyReview, held.dependencyReview);
    const extra = join(root, 'extra');
    await mkdir(extra);
    await writeFile(join(extra, 'composer.json'), '{"name":"fixture/shared"}');
    const ambiguous = await report(...packages, '--package', 'other=' + extra);
    assert.equal(ambiguous.dependencyReview.reviews[0].warnings[0].finding, 'ambiguous');
    await assert.rejects(report(...packages, '--package', 'typo=' + join(root, 'absent'), '--strict'),
      e => e.code === 2 && rejected('discover.unreadable')(e) && !e.stdout.includes(root));
    await assert.rejects(report(...packages.slice(2)), rejected('status.missing-subject'));
    await assert.rejects(report(...packages, '--package', 'other=' + base), rejected('status.duplicate-root'));
    await assert.rejects(report(...packages, ...packages), {code: 2});
    await assert.rejects(json('status', '--store', runs, '--run', runId, ...packages), rejected('status.usage'));
    assert.deepEqual(await inventory(storePath), saved);
    await retain();
  });
  const before = await inventory(storePath);
  const initial = await report('--strict');
  assert.equal(initial.evaluation.status, 'current');
  assert.equal(initial.details[0].dependencies[1].selectors[1].value, 'z\u202e\u2028\u009b.js');
  const summary = (await status()).stdout;
  assert.match(summary, /^Certificates: .*1 unchecked/);
  assert.doesNotMatch(summary, /Authority:|Evidence:|Checkpoint:|sha256:/);
  await assert.rejects(report('--details'), rejected('status.usage'));
  const display = (await status('--details')).stdout;
  assert.ok(display.includes('z\\u{202e}\\u{2028}\\u{9b}.js'));
  assert.doesNotMatch(display, /[\u202e\u2028\u009b]/u);
  assert.equal(initial.liveTargets, 'unchecked');
  assert.equal(initial.certificates.areas[0].status, 'unchecked');
  const live = ['--live', 'consumer=' + project, '--live', 'base=' + base];
  const hold = reason => error => error.code === 1 && JSON.parse(error.stdout).result.checks.some(row => row.status === reason);
  const attached = await report(...live, '--strict');
  assert.equal(attached.liveTargets, 'matched');
  assert.equal(attached.certificates.counts.matched, 1);
  const branch = await git(base, 'branch', '--show-current');
  assert.deepEqual(attached.checks.find(row => row.targetId === 'base').candidate, {branch, commit: first});
  await git(base, 'switch', '-q', '--detach');
  const detached = await report(...live, '--strict');
  assert.equal(detached.liveTargets, 'matched');
  assert.deepEqual(detached.checks.find(row => row.targetId === 'base').candidate, {branch: null, commit: first});
  assert.match((await status(...live)).stdout, /base: matched .*detached HEAD/u);
  await git(base, 'switch', '-q', branch);
  await assert.rejects(report(...live.slice(0, 2)), hold('missing-root'));
  await assert.rejects(report(...live, '--live', 'unknown=' + root), hold('unobserved'));
  await assert.rejects(report(...live.slice(0, 2), '--live', 'base=' + join(root, 'absent')), hold('unreadable'));
  await assert.rejects(report(...live, '--package', 'base=' + project), rejected('status.mapping-conflict'));
  await writeFile(join(base, 'shared.js'), 'dirty');
  await assert.rejects(report(...live), hold('dirty'));
  await assert.rejects(invoke(...observeArgs('base', base, (await createStoredSuiteCheckpoint({storePath})).digest)),
    rejected('suite.dirty-target'));
  assert.deepEqual(await report(), initial);
  assert.deepEqual(await inventory(storePath), before);
  await writeFile(join(base, 'shared.js'), 'export const value = 1;');
  const second = await commit(base, 'README.md', 'unrelated');
  await assert.rejects(report(...live), hold('changed'));
  await observe('base', base, second, first);
  await assert.rejects(status('--json'), e => e.code === 4 && JSON.parse(e.stdout).error.code === 'evaluation.checkpoint-mismatch');
  await retain();
  assert.equal((await report('--strict')).evaluation.status, 'current');
  assert.equal((await report(...live, '--strict')).liveTargets, 'matched');
  assert.equal((await report(...live, '--strict')).certificates.counts.matched, 1);
  const third = await commit(base, 'shared.js', 'export const value = 0;');
  const observed = await observe('base', base, third, second);
  await assert.rejects(evaluate(accepted.checkpointDigest), rejected('evaluation.checkpoint-mismatch'));
  await retain([identity, {...identity, claimId: 'missing'}]);
  const final = await inventory(storePath);
  const result = await report();
  const affected = await evaluate(lastCheckpoint);
  assert.deepEqual(affected.evaluation.results.map(row => row.status), ['invalidated', 'current', 'missing']);
  assert.deepEqual(affected.evaluation.results[0], result.evaluation.results[0]);
  const [changed, missing] = result.evaluation.results;
  assert.equal(changed.status, 'invalidated');
  assert.deepEqual(result.certificates.areas.map(area => area.status), ['recheck', 'hold']);
  assert.match((await status()).stdout, /Recheck: consumer\/review\/behavior/);
  assert.equal(result.details[0].dependencies[0].observedSnapshot, observed);
  assert.equal(result.details[0].dependencies[0].selectors[0].value, 'shared.js');
  assert.equal(result.details[0].basis.evidence[0].id, 'report');
  assert.equal(result.details[1].basis, null);
  assert.equal(changed.invalidations[0].relationship, 'cross-target');
  assert.equal(changed.invalidations[0].path, 'shared.js');
  assert.equal(missing.status, 'missing');
  assert.match(result.nextAction, /consumer\/review\/behavior/);
  assert.match((await status('--details')).stdout, /cross-target base modify "shared.js"/);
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

  const renewed = await review('recheck', identity, [{...dependencies[0], sourceSnapshot: observed}, dependencies[1]],
    lastCheckpoint, accepted.claimDigest);
  const renewArgs = await renewed.inputArgs('claim', renewed.decision);
  const renewPreview = await suite(...renewArgs);
  const successor = await suite(...renewArgs, '--apply', renewPreview.previewDigest);
  const recovered = await evaluate(successor.checkpointDigest);
  assert.deepEqual(recovered.evaluation.results.map(row => row.status), ['current', 'current', 'missing']);
  assert.deepEqual(recovered.details[1], localResult.details[1]);
  assert.equal(recovered.details[0].basis.supportingRun.runId, renewed.runId);
  assert.notEqual(renewed.runId, runId);
  assert.match(recovered.nextAction, /consumer\/review\/missing/);
  assert.equal(hash(await readFile(requirements)), approved);

  await t.test('a separate installed client recovers the same review after an upgrade and rollback', async () => {
    const client = join(root, 'client');
    await mkdir(client);
    await writeFile(join(client, 'package.json'), '{"private":true}');
    const [major, minor, patch] = archive.version.split('-')[0].split('.').map(Number);
    const newer = await buildStandaloneArchive({outputDirectory: root, packageVersion: [major, minor, patch + 1].join('.')});
    const install = async pkg => {
      await copyFile(pkg.archivePath, join(client, pkg.filename));
      await exec('npm', ['install', '--save-dev', '--save-exact', '--offline', '--ignore-scripts', './' + pkg.filename],
        {cwd: client, env: {...process.env, npm_config_cache: join(root, 'cache-client')}});
    };
    const command = async (...args) => JSON.parse((await exec(join(client, 'node_modules/.bin/pcw'),
      [...args, '--json'], {cwd: client})).stdout).result;
    const update = expected => command('installation', 'update', '--project', '.', '--expected', expected);
    const recover = async digest => {
      assert.equal((await command('installation', 'validate', '--project', '.')).installationDigest, digest);
      assert.deepEqual(await command(...query(successor.checkpointDigest)), recovered);
    };
    const saved = await inventory(storePath);
    await install(archive);
    const prior = await command('installation', 'init', '--project', '.', '--profile', 'generic-repository');
    await recover(prior.installationDigest);
    const record = join(client, '.pcw/installation.json');
    const original = await readFile(record);
    await install(newer);
    await assert.rejects(update(hash('wrong')), rejected('installation.expected-mismatch'));
    assert.deepEqual(await readFile(record), original);
    assert.deepEqual(await inventory(storePath), saved);
    const upgraded = await update(prior.installationDigest);
    assert.notEqual(upgraded.installationDigest, prior.installationDigest);
    await recover(upgraded.installationDigest);
    await install(archive);
    const rollback = await update(upgraded.installationDigest);
    assert.equal(rollback.installationDigest, prior.installationDigest);
    assert.deepEqual(await readFile(record), original);
    await recover(prior.installationDigest);
    assert.deepEqual(await inventory(storePath), saved);
  });
});

test('doctor distinguishes unsupported entries from physical checkout differences', async t => {
  const {projectReport} = await import('../src/project.mjs');
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'pcw-doctor-')));
  t.after(() => rm(cwd, {recursive: true, force: true}));
  const git = (...args) => exec('git', ['-c', 'user.name=Example', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', ...args], {cwd});
  await git('init', '-q');
  await writeFile(join(cwd, '.gitattributes'), '*.txt text eol=crlf\n');
  await writeFile(join(cwd, 'sample.txt'), 'sample\r\n');
  await git('add', '.');
  await git('commit', '-qm', 'Sample');
  const report = () => projectReport(cwd, {diagnostics: true});
  const converted = await report();
  assert.equal(converted.checkout.status, 'dirty');
  assert.match(converted.checkout.hint, /line endings/u);
  await symlink('sample.txt', join(cwd, 'link'));
  await git('add', 'link');
  await git('commit', '-qm', 'Link');
  const unsupported = await report();
  assert.equal(unsupported.checkout.reason, 'adapter.entry-symlink');
  assert.match(unsupported.nextAction, /adapter.entry-symlink/u);
});
