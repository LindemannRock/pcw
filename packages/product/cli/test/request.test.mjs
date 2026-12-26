/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdtemp, realpath, rm, writeFile, readdir, readFile, rename} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import test from 'node:test';
import {buildStandaloneArchive} from '../scripts/build.mjs';
import {decodeResult, stepFor} from '../src/review.mjs';
import {prioritized} from '../src/project.mjs';
import {listing, render, visible} from '../src/resume.mjs';

test('an older decision cannot supply a behavior result and a disputed pass is unresolved', () => {
  assert.equal(decodeResult('PASS').outcome, 'unknown');
  assert.throws(() => decodeResult({version: 1, outcome: 'accepted', evidence: 'pass'}));
  for (const [state, outcome] of [['validated', 'failed'], ['validated', 'untested'], ['validated', 'unknown'],
    ['validated', 'inconclusive'], ['validation-rejected', 'met']]) {
    const request = {id: '1', comparison: 'matched', review: {state, outcome}};
    assert.equal(stepFor(request, {status: 'clean'}).role, 'owner');
    const row = listing({id: '1', target: '/shop', question: 'Test', snapshot: 'a'},
      {checkout: {snapshot: 'a'}, requests: [request]});
    assert.equal(visible([row], {filter: 'Completed', query: ''}).length, 0);
  }
});

test('a hold outranks current work and historical items cannot bury current decisions', () => {
  const stale = {id: 'old', comparison: 'changed', group: 'attention'};
  const pending = {id: 'pending', comparison: 'matched', group: 'pending'};
  const failed = {id: 'failed', comparison: 'matched', group: 'attention'};
  const hold = {...stale, id: 'hold', review: {state: 'hold'}};
  assert.deepEqual(prioritized([stale, pending, hold, failed]).map(x => x.latest), [hold, failed, pending, stale]);
});

test('past confirmed results never appear as current successes in the list', () => {
  const row = listing({id: '1', target: '/shop', question: 'Test', snapshot: 'old', created: 1},
    {checkout: {snapshot: 'new'}, requests: [{id: '1', review: {state: 'validated', outcome: 'met'}}]});
  const screen = render({rows: [row], filter: 'Needs attention', query: '', index: 0, target: '/shop'}, 80, 24, false);
  assert.match(screen, /Past review/);
  assert.doesNotMatch(screen, /Met · confirmed/);
});

test('installed menu and fresh command processes share decisions, scope, holds and successors', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-request-')));
  t.after(() => rm(root, {recursive: true, force: true}));
  const cwd = join(root, 'shop');
  const env = {...process.env, PCW_LOCAL_DIR: join(root, 'private'), CI: 'true'};
  execFileSync('git', ['init', '-q', cwd]);
  const run = (bin, args) => execFileSync(bin, args, {cwd, env, encoding: 'utf8'});
  const git = (...args) => run('git', args);
  const commit = () => {
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'snapshot');
  };
  const {filename} = await buildStandaloneArchive({outputDirectory: cwd});
  await writeFile(join(cwd, '.gitignore'), 'node_modules/\n');
  await writeFile(join(cwd, 'package.json'), '{"name":"owner","private":true}');
  run('npm', ['install', '--save-dev', '--ignore-scripts', '--offline', './' + filename]);
  const pcw = join(cwd, 'node_modules/.bin/pcw');
  run(pcw, ['installation', 'init', '--project', '.', '--profile', 'generic-repository']);
  commit();
  const client = (action, id, data, status = 0) => {
    const result = spawnSync(pcw, ['request', action, ...(id ? [id] : []), '--json'],
      {cwd, env, input: data ? JSON.stringify(data) : '', encoding: 'utf8'});
    assert.equal(result.status, status, result.stderr + result.stdout);
    const reply = JSON.parse(result.stdout);
    assert.equal(reply.ok, status === 0);
    return reply.result;
  };
  const menu = (...answers) => run(process.execPath, ['--input-type=module', '-e', `
    import {guide} from './node_modules/@lindemannrock/pcw/src/guided.mjs';
    const answers = JSON.parse(process.argv[1]);
    const log = console.log;
    await guide(undefined, process, '', {intro: log, outro: log, log: {info:log, warn:log, error:log, success:log},
      pickWork(_, rows) { return rows[Number(answers.shift())].note; },
      select({options}) {
        const value = answers.shift();
        if (!options.some(item => item.value === value)) throw Error(value);
        return value;
      },
      text({validate}) { const value = answers.shift(); if (validate(value)) throw Error(value); return value; }});
    if (answers.length) throw Error('Incomplete journey');
  `, JSON.stringify(answers)]);
  const status = () => JSON.parse(run(pcw, ['status', '--json'])).result;
  const snapshot = status().checkout.snapshot;
  const {id} = client('create', null, {question: 'Package name', expected: 'shop', files: ['package.json'], snapshot});
  const next = () => client('next', id);
  const draft = next();
  client('approve', id, {checkpoint: draft.checkpoint, actor: 'Owner', authorized: false}, 2);
  assert.match(menu('saved', '0', 'approve', 'Owner', 'confirm', 'exit'), /Scope approved/);
  client('begin', id, {checkpoint: draft.checkpoint, actor: 'writer'}, 1);
  const start = next().checkpoint;
  const lock = join(cwd, '.pcw/local', id + '.lock');
  await writeFile(lock, '');
  client('begin', id, {checkpoint: start, actor: 'writer'}, 1);
  assert.equal(next().request.review.busy, true);
  assert.equal(next().checkpoint, undefined);
  await rm(lock);
  assert.equal(next().checkpoint, start);
  client('begin', id, {checkpoint: start, actor: 'writer'});
  const submission = {actor: 'writer', evidence: 'Private observation\nSecond line', checkpoint: next().checkpoint, outcome: 'failed'};
  client('submit', id, {...submission, outcome: 'accepted'}, 2);
  client('submit', id, submission);
  client('submit', id, submission, 1);
  const pending = next();
  assert.equal(pending.request.review.result, submission.evidence);
  client('validate', id, {actor: 'WRITER', checkpoint: pending.checkpoint, evidence: 'mine', decision: 'valid'}, 1);
  assert.match(menu('saved', '0', 'validate', 'checker', 'Confirmed mismatch', 'valid', 'confirm', 'exit'), /Failure confirmed/);
  assert.equal(status().counts.attention, 1);
  assert.equal(status().requests[0].review.outcome, 'failed');
  assert.match(status().nextAction, /confirmed a failure/);
  for (const args of [['status'], ['request', 'show', id]]) {
    const text = run(pcw, args);
    assert.match(text, /Failure confirmed/);
    assert.doesNotMatch(text, /Private observation|Confirmed mismatch/);
  }
  assert.doesNotMatch(run(pcw, ['doctor', '--json']), /Package name|Private observation|Confirmed mismatch|confirmed a failure/);
  const store = join(env.PCW_LOCAL_DIR, (await readdir(env.PCW_LOCAL_DIR)).find(name => name.endsWith(id)));
  const head = join(store, '4.json');
  const before = await readFile(head);
  await rename(head, head + '.saved');
  assert.equal(next().request.review.state, 'hold');
  assert.equal(next().checkpoint, undefined);
  await rename(head + '.saved', head);
  await writeFile(join(cwd, 'README.md'), 'docs');
  assert.equal(next().request.step.action, null);
  commit();
  const changed = next();
  assert.equal(changed.request.impact, 'Outside scope');
  const version = client('refresh', id, {snapshot: changed.checkout.snapshot, checkpoint: changed.checkpoint, files: []});
  assert.equal(client('next', version.id).request.files, undefined);
  assert.equal(next().historical, true);
  assert.equal(next().request.latestId, version.id);
  assert.equal(client('next', version.id).request.previous.outcome, 'failed');
  assert.equal(next().checkpoint, undefined);
  assert.equal(status().counts.pending, 1);
  assert.deepEqual(await readFile(head), before);
  const v = () => client('next', version.id);
  client('approve', version.id, {checkpoint: v().checkpoint, actor: 'Owner', authorized: true});
  assert.match(menu('saved', '0', 'begin', 'tester', 'confirm', 'submit', 'tester', 'test inconclusive',
    'inconclusive', 'confirm', 'exit'), /Independent check needed/);
  client('validate', version.id, {checkpoint: v().checkpoint, actor: 'other', evidence: 'Insufficient data', decision: 'invalid'});
  assert.match(menu('saved', '0', 'exit'), /Rejected by the validator/);
  assert.equal(git('status', '--porcelain'), '');
  const linked = join(root, 'another shop');
  git('clone', '-q', '--no-local', '.', linked);
  const linkedStatus = JSON.parse(run(pcw, ['status', '--target', linked, '--json'])).result;
  assert.equal(linkedStatus.requests.length, 0);
  const instructions = menu('more', 'add', linked, 'yes', 'request', 'Name', 'shop', 'yes', 'approve', 'confirm',
    'begin', 'tester', 'confirm', 'instructions', 'back', 'exit');
  assert.match(instructions, /node_modules\/\.bin\/pcw target compare --target '.*another shop'/);
  assert.match(instructions, /request submit .*--target '.*another shop' --json/);
  assert.doesNotMatch(instructions, /npx pcw target compare/);
});
