/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const IMPORT = /(?:import|export)\s+(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/gu;
const NETWORK = new Set(['node:child_process', 'node:net', 'node:http', 'node:https', 'node:http2', 'node:tls', 'node:dns', 'node:dgram']);
const WORKSPACE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');

async function packageEntry(specifier) {
  const [scope, name, ...subpath] = specifier.split('/');
  const packageRoot = join(WORKSPACE_ROOT, 'node_modules', scope, name);
  const manifest = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
  const key = subpath.length === 0 ? '.' : `./${subpath.join('/')}`;
  return join(packageRoot, manifest.exports[key]);
}

async function walk(entry, forbidden, visited = new Set()) {
  const path = resolve(entry);
  if (visited.has(path)) return;
  visited.add(path);
  const source = await readFile(path, 'utf8');
  for (const match of source.matchAll(IMPORT)) {
    const specifier = match[1] ?? match[2];
    assert.ok(!forbidden.has(specifier), `${path} imports forbidden capability ${specifier}`);
    if (specifier.startsWith('.')) await walk(resolve(dirname(path), specifier), forbidden, visited);
    else if (specifier.startsWith('@proof-carrying-workflows/')) await walk(await packageEntry(specifier), forbidden, visited);
  }
}

test('default bridge graph has no filesystem, child-process, or network capability', async () => {
  await walk(new URL('../src/index.mjs', import.meta.url).pathname, new Set([...NETWORK, 'node:fs', 'node:fs/promises']));
});

test('bridge and evidence inspection graphs have no child-process or network capability', async () => {
  await walk(new URL('../src/inspection.mjs', import.meta.url).pathname, NETWORK);
  await walk(await packageEntry('@proof-carrying-workflows/evidence/inspection'), NETWORK);
});

test('packed public source and documentation contain no private host paths or network locations', async () => {
  const packageRoot = resolve(WORKSPACE_ROOT, 'packages/profiles/craft-plugin/evidence');
  const paths = [join(packageRoot, 'README.md'), ...await readdir(join(packageRoot, 'src')).then((entries) => entries.map((entry) => join(packageRoot, 'src', entry)))];
  for (const path of paths) {
    const source = await readFile(path, 'utf8');
    assert.equal(/\/Users\/|\/home\/|https?:\/\//u.test(source), false, path);
  }
});
