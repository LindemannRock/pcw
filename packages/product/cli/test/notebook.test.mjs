/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {cp, link, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';
import {projectReport} from '../src/project.mjs';
import {notebook, remember, compareFiles, fileList, versions} from '../src/notebook.mjs';

const git = async (cwd, ...args) => (await promisify(execFile)('git', args, {cwd})).stdout;
const save = project => remember(project, 'snapshot', {kind: 'request', question: 'Private request', expected: ''});

test('different requests stay separate; only explicit unambiguous links create history', () => {
  const original = {created: 1, id: 'a', question: 'URL', expected: 'slug'};
  const second = {...original, created: 2, previousId: 'a', id: 'b'};
  const third = {...second, created: 3, previousId: 'b', id: 'c'};
  assert.deepEqual(versions([third, second, original]), [{latest: third, history: [second, original]}]);
  assert.equal(versions([original, {...second, previousId: undefined}]).length, 2);
  assert.equal(versions([original, {...second, expected: 'other'}]).length, 2);
  assert.equal(versions([original, second, {...second, id: 'd'}]).length, 3);
});

test('scope compares exact Git paths and never guesses from unavailable snapshots', async t => {
  const {project} = await fixture(t);
  const tree = async () => 'git-tree:sha1:' + (await git(project, 'write-tree')).trim();
  const before = await tree();
  await mkdir(join(project, 'src'));
  await writeFile(join(project, 'src', 'rate.js'), 'test');
  await git(project, 'add', 'src');
  const after = await tree();
  assert.equal((await compareFiles(project, before, before)).label, 'Unchanged');
  assert.equal((await compareFiles(project, before, after)).label, 'Scope unknown');
  assert.equal((await compareFiles(project, before, after, ['sr'])).label, 'Outside scope');
  assert.deepEqual((await compareFiles(project, after, before, fileList('src, tests'))).relevant, ['src/rate.js']);
  assert.equal((await compareFiles(project, before, after, ['src/rate.js'])).label, 'Recheck needed');
  assert.equal((await compareFiles(project, before, 'dirty', ['src'])).label, 'Scope unknown');
  for (const bad of ['../src', '/tmp', 'foo/*', '.git/config']) assert.equal(fileList(bad), null);
});

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-notes.')));
  t.after(() => rm(root, {recursive: true, force: true}));
  const project = join(root, 'shop');
  await git(root, 'init', '-q', project);
  return {root, project};
}

test('automatic exclusion preserves Git state, survives renames and rejects copied records', async t => {
  const {root, project} = await fixture(t);
  const exclude = join(project, '.git/info/exclude');
  await writeFile(exclude, '# preserve my rule\n/private');
  const first = await save(project);
  await save(project);
  assert.equal(await readFile(exclude, 'utf8'), '# preserve my rule\n/private\n/.pcw/local/\n');
  await git(project, 'add', '.');
  assert.equal(await git(project, 'status', '--porcelain'), '');
  const moved = join(root, 'renamed');
  await rename(project, moved);
  const found = (await notebook(moved)).notes.find(note => note.id === first.id);
  assert.deepEqual(found, {...first, target: moved});
  await cp(moved, project, {recursive: true});
  assert.ok((await notebook(project)).warning);
  await assert.rejects(save(project));
  assert.equal((await notebook(moved)).notes.length, 2);
});

test('tracked requests, removed exclusions and linked private paths stop local storage', async t => {
  const {project, root} = await fixture(t);
  await save(project);
  await writeFile(join(project, '.git/info/exclude'), '');
  assert.ok((await notebook(project)).warning);
  await git(project, 'add', '-f', '.pcw/local');
  await assert.rejects(save(project));
  assert.ok((await notebook(project)).warning);
  const other = join(root, 'other');
  await git(root, 'init', '-q', other);
  await mkdir(join(other, '.pcw'));
  await symlink(join(project, '.pcw/local'), join(other, '.pcw/local'));
  await assert.rejects(save(other));
  assert.ok((await notebook(other)).warning);
});

test('a missing HEAD keeps local requests visible without confirming current files', async t => {
  const {project} = await fixture(t);
  const note = await save(project);
  const report = await projectReport(project);
  assert.equal(report.checkout.status, 'unavailable');
  assert.equal(report.requests[0].id, note.id);
  assert.equal(report.requests[0].comparison, 'unknown');
});

test('Finder files and unfinished writes do not hide requests or grant authority', async t => {
  const {project} = await fixture(t);
  const first = await save(project);
  const dir = join(project, '.pcw/local/requests');
  const temp = join(dir, '.pcw-' + first.id + '.tmp');
  await writeFile(join(dir, '.DS_Store'), 'metadata');
  await writeFile(temp, '{', {mode: 0o600});
  assert.deepEqual((await notebook(project)).notes, [first]);
  await save(project);
  assert.equal((await notebook(project)).notes.length, 2);
  assert.equal(await readFile(temp, 'utf8'), '{');
  await rm(join(dir, '.DS_Store'));
  await symlink(temp, join(dir, '.DS_Store'));
  assert.ok((await notebook(project)).warning);
});

test('damaged published records block writes and recover only with original bytes', async t => {
  const {project} = await fixture(t);
  const first = await save(project);
  const second = await save(project);
  const path = join(project, '.pcw/local/requests', first.id + '.json');
  const original = await readFile(path);
  await writeFile(path, '');
  const held = await notebook(project);
  assert.ok(held.warning.includes(first.id));
  assert.deepEqual(held.notes, []);
  await assert.rejects(save(project));
  assert.equal(await readFile(path, 'utf8'), '');
  await writeFile(path, original);
  assert.deepEqual((await notebook(project)).notes.map(note => note.id).sort(), [first.id, second.id].sort());
});

test('a changed physical key cannot rebind history even at the original path', async t => {
  const {project} = await fixture(t);
  const note = await save(project);
  const path = join(project, '.pcw/local/requests', note.id + '.json');
  const original = await readFile(path);
  await writeFile(path, JSON.stringify({...JSON.parse(original), key: '0'.repeat(64)}));
  assert.match((await notebook(project)).warning, /original checkout/);
  await assert.rejects(save(project));
  await writeFile(path, original);
  assert.deepEqual((await notebook(project)).notes, [note]);
});

test('interruption after publication identifies the record and never overwrites it', async t => {
  const {project} = await fixture(t);
  const note = await save(project);
  const dir = join(project, '.pcw/local/requests');
  const record = join(dir, note.id + '.json');
  const temp = join(dir, '.pcw-00000000-0000-4000-8000-000000000000.tmp');
  const original = await readFile(record);
  await link(record, temp);
  const held = await notebook(project);
  assert.ok(held.warning.includes(note.id));
  assert.match(held.warning, /temporary hard link .*000000000000.tmp/);
  await assert.rejects(save(project));
  assert.deepEqual(await readFile(record), original);
  await rm(temp);
  assert.deepEqual((await notebook(project)).notes, [note]);
});

test('overlapping saves preserve all requests and leave no temporary names', async t => {
  const {project} = await fixture(t);
  const first = await save(project);
  const others = await Promise.all(Array.from({length: 4}, () => save(project)));
  const saved = await notebook(project);
  assert.equal(saved.warning, undefined);
  assert.deepEqual(saved.notes.map(note => note.id).sort(), [first, ...others].map(note => note.id).sort());
  const entries = await readdir(join(project, '.pcw/local/requests'));
  assert.deepEqual(entries.sort(), saved.notes.map(note => note.id + '.json').sort());
});
