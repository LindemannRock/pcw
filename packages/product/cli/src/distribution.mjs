/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';
import {lstat, readFile, readdir, readlink} from 'node:fs/promises';
import {join} from 'node:path';

export const DISTRIBUTION_FORMAT = 'proof-carrying-workflows.distribution-manifest';
export const DISTRIBUTION_VERSION = '1';
export const DISTRIBUTION_MANIFEST_PATH = 'distribution/manifest.json';
export const DISTRIBUTION_CONTENT_SERIALIZATION = 'pcw-distribution-file-set-v1';

export function digestBytes(bytes) {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

// npm generates these links from the bundled dependencies' bin declarations.
const bundledBins = new Map([
  ['pcw', '../@proof-carrying-workflows/orchestrator/src/cli.mjs'],
  ['pcw-evaluate', '../@proof-carrying-workflows/kernel/src/cli.mjs'],
  ['pcw-git-capture', '../@proof-carrying-workflows/git-adapter/src/cli.mjs'],
  ['pcw-git-worktree-capture', '../@proof-carrying-workflows/git-adapter/src/worktree-cli.mjs'],
]);

async function filesBelow(root, relative = '') {
  const directory = relative === '' ? root : join(root, ...relative.split('/'));
  const names = await readdir(directory);
  const files = [];
  for (const name of names.sort()) {
    const path = relative === '' ? name : `${relative}/${name}`;
    if (path === DISTRIBUTION_MANIFEST_PATH) continue;
    const absolute = join(root, ...path.split('/'));
    const stats = await lstat(absolute);
    if (path === 'node_modules/.bin' && !stats.isDirectory()) throw new Error('distribution.bin-entry');
    if (relative === 'node_modules/.bin') {
      if (!stats.isSymbolicLink() || await readlink(absolute) !== bundledBins.get(name)) throw new Error('distribution.bin-entry');
      continue;
    }
    if (stats.isSymbolicLink() || (!stats.isDirectory() && !stats.isFile())) throw new Error('distribution.entry-unsafe');
    if (stats.isDirectory()) files.push(...await filesBelow(root, path));
    else files.push(path);
  }
  return files;
}

export async function computeDistributionContentDigest(root) {
  const hash = createHash('sha256');
  hash.update('proof-carrying-workflows.distribution-file-set\0v1\0');
  for (const path of await filesBelow(root)) {
    const pathBytes = Buffer.from(path, 'utf8');
    const bytes = await readFile(join(root, ...path.split('/')));
    hash.update(String(pathBytes.length));
    hash.update('\0');
    hash.update(pathBytes);
    hash.update('\0');
    hash.update(String(bytes.length));
    hash.update('\0');
    hash.update(bytes);
    hash.update('\0');
  }
  return `sha256:${hash.digest('hex')}`;
}
