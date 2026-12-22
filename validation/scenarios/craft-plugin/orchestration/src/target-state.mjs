/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {lstat, open, readdir, readlink, realpath} from 'node:fs/promises';
import {isAbsolute, join, relative, resolve, sep} from 'node:path';
import {promisify} from 'node:util';
import {canonicalize, compareStrings} from '@proof-carrying-workflows/kernel';
import {digestBytes, digestRecord} from './contracts.mjs';
import {CraftOrchestrationError} from './errors.mjs';

const execFileAsync = promisify(execFile);
const MAX_LINK_PAYLOAD_BYTES = 64 * 1024;

function controlledGitEnvironment() {
  const environment = {};
  for (const [key, value] of Object.entries(process.env)) if (!key.toUpperCase().startsWith('GIT_')) environment[key] = value;
  const nullDevice = process.platform === 'win32' ? 'NUL' : '/dev/null';
  return {...environment, GIT_ALLOW_PROTOCOL: '', GIT_ATTR_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: nullDevice, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_SYSTEM: nullDevice, GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat', GIT_PROTOCOL_FROM_USER: '0', GIT_TERMINAL_PROMPT: '0', LANG: 'C', LC_ALL: 'C', PAGER: 'cat'};
}

function inside(parent, candidate) {
  const value = relative(parent, candidate);
  return value !== '' && !isAbsolute(value) && value !== '..' && !value.startsWith(`..${sep}`);
}

async function canonicalDirectory(path, code) {
  if (typeof path !== 'string' || !isAbsolute(path) || resolve(path) !== path) throw new CraftOrchestrationError(code);
  const stats = await lstat(path).catch(() => null);
  if (stats === null || !stats.isDirectory() || stats.isSymbolicLink() || await realpath(path).catch(() => null) !== path) throw new CraftOrchestrationError(code);
  return path;
}

async function hashFile(path, size) {
  if (size > 256 * 1024 * 1024) throw new CraftOrchestrationError('craft-assessment.target-file-limit');
  const hash = createHash('sha256');
  const handle = await open(path, 'r');
  try {
    for await (const chunk of handle.createReadStream({autoClose: false})) hash.update(chunk);
  } finally { await handle.close(); }
  return `sha256:${hash.digest('hex')}`;
}

async function linkIdentity(path, before) {
  if (before.size > BigInt(MAX_LINK_PAYLOAD_BYTES)) throw new CraftOrchestrationError('craft-assessment.target-link-limit');
  let payload;
  try {
    payload = await readlink(path, {encoding: 'buffer'});
  } catch {
    throw new CraftOrchestrationError('craft-assessment.target-link-unsafe');
  }
  if (payload.length > MAX_LINK_PAYLOAD_BYTES) throw new CraftOrchestrationError('craft-assessment.target-link-limit');
  const after = await lstat(path, {bigint: true}).catch(() => null);
  if (
    after === null || !after.isSymbolicLink() || after.dev !== before.dev || after.ino !== before.ino ||
    after.mode !== before.mode || after.size !== before.size || after.mtimeNs !== before.mtimeNs
  ) throw new CraftOrchestrationError('craft-assessment.target-link-unstable');
  return {linkPayloadByteCount: payload.length, linkPayloadDigest: digestBytes(payload)};
}

async function inventory(root) {
  const entries = [];
  const pending = [{absolute: root, portable: '.'}];
  while (pending.length > 0) {
    const current = pending.pop();
    const stats = await lstat(current.absolute, {bigint: true});
    const common = {path: current.portable, mode: Number(stats.mode), modifiedNanoseconds: stats.mtimeNs.toString(), size: stats.size.toString()};
    if (stats.isDirectory()) {
      entries.push({...common, kind: 'directory'});
      const children = await readdir(current.absolute);
      children.sort(compareStrings).reverse();
      for (const name of children) pending.push({absolute: join(current.absolute, name), portable: current.portable === '.' ? name : `${current.portable}/${name}`});
    } else if (stats.isFile()) entries.push({...common, kind: 'file', digest: await hashFile(current.absolute, Number(stats.size))});
    else if (stats.isSymbolicLink()) entries.push({...common, kind: 'link', ...await linkIdentity(current.absolute, stats)});
    else throw new CraftOrchestrationError('craft-assessment.target-entry-unsafe');
    if (entries.length + pending.length > 100_000) throw new CraftOrchestrationError('craft-assessment.target-entry-limit');
  }
  return entries.sort((left, right) => compareStrings(left.path, right.path));
}

export async function captureExactTargetState({workspaceRoot, pluginTarget}) {
  const workspace = await canonicalDirectory(workspaceRoot, 'craft-assessment.workspace-invalid');
  if (typeof pluginTarget !== 'string' || pluginTarget.split('/').some((part) => part === '' || part === '.' || part === '..') || pluginTarget.startsWith('/') || pluginTarget.includes('\\')) throw new CraftOrchestrationError('craft-assessment.target-invalid');
  const target = join(workspace, ...pluginTarget.split('/'));
  if (!inside(workspace, target)) throw new CraftOrchestrationError('craft-assessment.target-invalid');
  await canonicalDirectory(target, 'craft-assessment.target-invalid');
  const files = await inventory(target);
  let status;
  try {
    const result = await execFileAsync('git', ['--no-pager', '--no-replace-objects', '--no-optional-locks', '-c', 'core.hooksPath=', '-c', 'diff.external=', '-C', target, 'status', '--porcelain=v1', '--ignored', '--untracked-files=all', '-z'], {encoding: 'buffer', env: controlledGitEnvironment(), maxBuffer: 16 * 1024 * 1024, timeout: 15_000, windowsHide: true});
    status = {byteCount: result.stdout.length, digest: digestBytes(result.stdout)};
  } catch { throw new CraftOrchestrationError('craft-assessment.git-status-failed'); }
  const record = canonicalize({files, status});
  return canonicalize({digest: digestRecord(record), fileCount: files.filter(({kind}) => kind === 'file').length, record});
}
