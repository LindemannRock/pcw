/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';
import {constants as fsConstants} from 'node:fs';
import {lstat, open, readdir, readlink, realpath} from 'node:fs/promises';
import {join, relative, resolve, sep} from 'node:path';

import {DockerEngineAdapterError} from './errors.mjs';

const MAX_ENTRIES = 100_000;
const MAX_FILE_BYTES = 1_073_741_824;
const MAX_TOTAL_BYTES = 4_294_967_296;

function frame(hash, value) {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8');
  const size = Buffer.alloc(8); size.writeBigUInt64BE(BigInt(bytes.length));
  hash.update(size); hash.update(bytes);
}

function sameStat(left, right) {
  return left.dev === right.dev && left.ino === right.ino && left.mode === right.mode &&
    left.size === right.size && left.mtimeNs === right.mtimeNs;
}

async function inspectRegularFile(path, first) {
  if (first.size > MAX_FILE_BYTES) throw new DockerEngineAdapterError('docker-engine.input-too-large');
  const handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const opened = await handle.stat({bigint: true});
    if (!opened.isFile() || !sameStat(first, opened)) throw new DockerEngineAdapterError('docker-engine.input-drift');
    const hash = createHash('sha256'); let size = 0;
    for await (const chunk of handle.createReadStream({autoClose: false})) { size += chunk.length; hash.update(chunk); }
    const after = await handle.stat({bigint: true});
    const entry = await lstat(path, {bigint: true});
    if (BigInt(size) !== first.size || !sameStat(first, after) || !sameStat(first, entry)) throw new DockerEngineAdapterError('docker-engine.input-drift');
    return {size, digest: hash.digest('hex')};
  } finally { await handle.close(); }
}

async function inspectLink(path, first) {
  const payload = await readlink(path, {encoding: 'buffer'});
  const after = await lstat(path, {bigint: true});
  if (!sameStat(first, after) || BigInt(payload.length) !== first.size) throw new DockerEngineAdapterError('docker-engine.input-drift');
  return {size: payload.length, digest: createHash('sha256').update(payload).digest('hex')};
}

export async function computeReadOnlyInputTreeDigest(root, limits = {}) {
  const maximumEntries = limits.maximumEntries ?? MAX_ENTRIES;
  const maximumBytes = limits.maximumBytes ?? MAX_TOTAL_BYTES;
  if (typeof root !== 'string' || !root.startsWith('/') || root === '/' || resolve(root) !== root ||
    !Number.isSafeInteger(maximumEntries) || maximumEntries < 1 ||
    !Number.isSafeInteger(maximumBytes) || maximumBytes < 1) throw new DockerEngineAdapterError('docker-engine.input-invalid');
  const rootStat = await lstat(root, {bigint: true});
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || await realpath(root) !== root) throw new DockerEngineAdapterError('docker-engine.input-invalid');
  const rows = []; let totalBytes = 0;
  async function visit(directory) {
    const names = await readdir(directory, {encoding: 'buffer'});
    names.sort(Buffer.compare);
    for (const nameBytes of names) {
      const name = nameBytes.toString('utf8');
      if (Buffer.compare(Buffer.from(name, 'utf8'), nameBytes) !== 0 || name === '.' || name === '..' || name.includes('/') || name.includes('\0')) {
        throw new DockerEngineAdapterError('docker-engine.input-invalid');
      }
      const path = join(directory, name);
      const relativePath = relative(root, path).split(sep).join('/');
      if (relativePath === '' || relativePath.startsWith('../') || rows.length >= maximumEntries) throw new DockerEngineAdapterError('docker-engine.input-too-large');
      const first = await lstat(path, {bigint: true});
      if (first.isDirectory() && !first.isSymbolicLink()) {
        rows.push({path: relativePath, type: 'directory', mode: Number(first.mode & 0o7777n), size: 0, digest: ''});
        await visit(path);
        const after = await lstat(path, {bigint: true});
        if (!sameStat(first, after)) throw new DockerEngineAdapterError('docker-engine.input-drift');
      } else if (first.isFile()) {
        const inspected = await inspectRegularFile(path, first); totalBytes += inspected.size;
        rows.push({path: relativePath, type: 'file', mode: Number(first.mode & 0o7777n), ...inspected});
      } else if (first.isSymbolicLink()) {
        const inspected = await inspectLink(path, first); totalBytes += inspected.size;
        rows.push({path: relativePath, type: 'link', mode: Number(first.mode & 0o7777n), ...inspected});
      } else throw new DockerEngineAdapterError('docker-engine.input-unsafe');
      if (totalBytes > maximumBytes) throw new DockerEngineAdapterError('docker-engine.input-too-large');
    }
  }
  await visit(root);
  const finalRoot = await lstat(root, {bigint: true});
  if (!sameStat(rootStat, finalRoot)) throw new DockerEngineAdapterError('docker-engine.input-drift');
  const hash = createHash('sha256');
  frame(hash, 'proof-carrying-workflows.read-only-input-tree-v1');
  for (const row of rows) {
    frame(hash, row.path); frame(hash, row.type); frame(hash, row.mode); frame(hash, row.size); frame(hash, row.digest);
  }
  return Object.freeze({version: '1', contentDigest: `sha256:${hash.digest('hex')}`, entries: rows.length, bytes: totalBytes});
}

export async function verifyReadOnlyInputTrees(plan) {
  const observations = [];
  for (const input of plan.inputs) {
    const observed = await computeReadOnlyInputTreeDigest(input.sourcePath);
    if (observed.contentDigest !== input.contentDigest) throw new DockerEngineAdapterError('docker-engine.input-drift');
    observations.push(Object.freeze({id: input.id, contentDigest: observed.contentDigest, entries: observed.entries, bytes: observed.bytes}));
  }
  return Object.freeze(observations);
}
