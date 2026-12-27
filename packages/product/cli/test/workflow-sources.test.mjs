/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, realpath, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {guidanceFor, projectConfig} from '../src/workflow-sources.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'pcw-guides-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const project = join(root, 'project');
  for (const path of ['project/.pcw', '.pcw', 'project/docs', 'external']) await mkdir(join(root, path), {recursive: true});
  const put = (file, data) => writeFile(join(root, file), typeof data === 'string' ? data : JSON.stringify(data));
  const configure = data => put('project/.pcw/config.json', data);
  const inspect = async () => guidanceFor(project, await projectConfig(project), root);
  return {root, put, configure, inspect};
}

test('project selection is explicit, aliases are local first and user roots stay private', async t => {
  const {root, put, configure, inspect} = await fixture(t);
  await put('.pcw/sources.json', {version: 1, sources: {team: join(root, 'external'), local: join(root, 'missing')}});
  assert.equal(await inspect(), undefined);
  await configure({version: 1, suite: 'shop'});
  assert.equal(await inspect(), undefined);
  await put('external/pcw-source.json', {version: 1, profiles: {sample: 'policy.md'}});
  await put('external/policy.md', 'Example');
  await put('project/docs/pcw-source.json', {version: 1, workflows: {review: 'review.md'}});
  await put('project/docs/review.md', 'Example');
  await configure({version: 1, suite: 'shop', workflows: {audit: 'local:review'}, profile: 'team:sample',
    sources: {local: 'docs'}, records: {root: '.internal'}});
  assert.deepEqual(await inspect(), {status: 'available', records: {root: '.internal'}, documents: [
    {kind: 'workflows', task: 'audit', ref: 'local:review', location: 'project', path: 'docs/review.md'},
    {kind: 'profiles', task: 'profile', ref: 'team:sample', location: 'user', path: 'policy.md'},
  ]});
});

test('invalid configuration, missing mappings and unsafe guide references cannot silently fall back', async t => {
  const {root, put, configure, inspect} = await fixture(t);
  for (const value of [{version: 2}, {version: 1, sources: {a: '../external'}}, {version: 1, extra: true},
    {version: 1, workflows: {audit: 'a:b:c'}}, {version: 1, records: {root: '/home'}}, '{"version":1,"suite":"x","suite":"y"}']) {
    await configure(value);
    await assert.rejects(inspect);
  }
  await configure({version: 1, workflows: {task: 'a:review'}});
  assert.equal((await inspect()).status, 'hold');
  await configure({version: 1, sources: {a: 'docs'}, workflows: {task: 'a:review'}});
  await put('external/test.md', 'ignored');
  await symlink(join(root, 'external/test.md'), join(root, 'project/docs/link.md'));
  for (const path of ['link.md', '../../external/test.md', 'unknown.md', 'run.mjs', '/tmp/path.md']) {
    await put('project/docs/pcw-source.json', {version: 1, workflows: {review: path}});
    assert.equal((await inspect()).status, 'hold');
  }
});
