/** @copyright Copyright (c) 2026 LindemannRock */
import {constants as fileConstants} from 'node:fs';
import {lstat, open, readdir, realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute, join, relative, resolve, sep} from 'node:path';
import {TextDecoder} from 'node:util';

import {
  canonicalize,
  compareStrings,
  stableStringify,
} from '@proof-carrying-workflows/kernel';

import {
  readAndValidateTree,
  resolveCommit,
  resolveTree,
  snapshotId,
  splitNulRecords,
  validatePortablePath,
} from './capture.mjs';
import {GitAdapterError, asGitAdapterError} from './errors.mjs';
import {runGit, runGitPredicate} from './git-runner.mjs';

const CONTRACT_VERSION = '1';
const PROVIDER = 'git';
const CAPTURE_MODE = 'working-tree';
const REVISION_MAX_LENGTH = 1024;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u;
const OBJECT_FORMAT_LENGTHS = Object.freeze({sha1: 40, sha256: 64});
const UTF8_DECODER = new TextDecoder('utf-8', {fatal: true});
const REGULAR_MODES = new Set(['100644', '100755']);
const RESULT_FORMAT = 'proof-carrying-workflows.git-worktree-result';
const INCLUSION_POLICY = 'git-worktree-v1:tracked-plus-untracked-nonignored-regular-files';
const DEFAULT_LIMITS = Object.freeze({maxChangedEntries: 100_000, maxHashedBytes: 1024 ** 3});

function validateArguments(options) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new GitAdapterError('adapter.argument-invalid');
  }

  const keys = Object.keys(options).sort();
  if (keys.length !== 2 || keys[0] !== 'baselineRevision' || keys[1] !== 'repositoryPath') {
    throw new GitAdapterError('adapter.argument-invalid');
  }

  if (
    typeof options.repositoryPath !== 'string' ||
    options.repositoryPath.length === 0 ||
    CONTROL_CHARACTERS.test(options.repositoryPath) ||
    typeof options.baselineRevision !== 'string' ||
    options.baselineRevision.length === 0 ||
    options.baselineRevision.length > REVISION_MAX_LENGTH ||
    CONTROL_CHARACTERS.test(options.baselineRevision)
  ) {
    throw new GitAdapterError('adapter.argument-invalid');
  }
}

function decodeUtf8(value) {
  try {
    return UTF8_DECODER.decode(value);
  } catch {
    throw new GitAdapterError('adapter.path-encoding');
  }
}

function parseSingleLine(buffer, failureCode) {
  let value;
  try {
    value = UTF8_DECODER.decode(buffer).trim();
  } catch {
    throw new GitAdapterError(failureCode);
  }

  if (value.length === 0 || value.includes('\n') || value.includes('\r')) {
    throw new GitAdapterError(failureCode);
  }
  return value;
}

function validateObjectFormat(value) {
  if (!Object.hasOwn(OBJECT_FORMAT_LENGTHS, value)) {
    throw new GitAdapterError('adapter.object-format');
  }
  return value;
}

function validateObjectId(value, objectFormat) {
  if (
    value.length !== OBJECT_FORMAT_LENGTHS[objectFormat] ||
    !/^[0-9a-f]+$/u.test(value)
  ) {
    throw new GitAdapterError('adapter.object-id');
  }
}

function validateLimits(limits) {
  if (
    limits === null ||
    typeof limits !== 'object' ||
    !Number.isSafeInteger(limits.maxChangedEntries) ||
    limits.maxChangedEntries < 0 ||
    !Number.isSafeInteger(limits.maxHashedBytes) ||
    limits.maxHashedBytes < 0
  ) {
    throw new GitAdapterError('adapter.git-failed');
  }
}

function validateIndexMode(mode) {
  if (mode === '120000') {
    throw new GitAdapterError('adapter.entry-symlink');
  }
  if (mode === '160000') {
    throw new GitAdapterError('adapter.entry-gitlink');
  }
  if (!REGULAR_MODES.has(mode)) {
    throw new GitAdapterError('adapter.entry-unsupported');
  }
}

async function readIndexEntries(repositoryPath, objectFormat) {
  const stdout = await runGit(
    repositoryPath,
    ['ls-files', '--stage', '-z', '--'],
    'adapter.git-failed',
  );
  const entries = new Map();

  for (const rawRecord of splitNulRecords(stdout)) {
    const record = decodeUtf8(rawRecord);
    const match = /^([0-7]{6}) ([0-9a-f]+) ([0-3])\t([\s\S]+)$/u.exec(record);
    if (match === null) {
      throw new GitAdapterError('adapter.entry-unsupported');
    }
    const [, mode, objectId, stage, path] = match;
    validateObjectId(objectId, objectFormat);
    validatePortablePath(path);
    validateIndexMode(mode);
    if (stage !== '0') {
      throw new GitAdapterError('adapter.change-status-unmerged');
    }
    if (entries.has(path)) {
      throw new GitAdapterError('adapter.path-duplicate');
    }
    entries.set(path, {mode, objectId});
  }
  return entries;
}

async function validateIndexFlags(repositoryPath) {
  const stdout = await runGit(repositoryPath, ['ls-files', '-v', '-z', '--'], 'adapter.git-failed');
  for (const rawRecord of splitNulRecords(stdout)) {
    const record = decodeUtf8(rawRecord);
    if (!/^[A-Za-z?] [\s\S]+$/u.test(record)) {
      throw new GitAdapterError('adapter.git-failed');
    }
    const tag = record[0];
    if (tag >= 'a' && tag <= 'z') {
      throw new GitAdapterError('adapter.worktree-assume-unchanged');
    }
    if (tag === 'S') {
      throw new GitAdapterError('adapter.worktree-skip-worktree');
    }
  }
}

async function readUntrackedPaths(repositoryPath) {
  const stdout = await runGit(
    repositoryPath,
    ['ls-files', '--others', '--exclude-standard', '-z', '--'],
    'adapter.git-failed',
  );
  const paths = [];
  const seen = new Set();
  for (const rawRecord of splitNulRecords(stdout)) {
    const path = decodeUtf8(rawRecord);
    validatePortablePath(path);
    if (seen.has(path)) {
      throw new GitAdapterError('adapter.path-duplicate');
    }
    seen.add(path);
    paths.push(path);
  }
  return paths;
}

function addDirectoryAncestors(paths, path) {
  const components = path.split('/');
  components.pop();
  let current = '';
  for (const component of components) {
    current = current === '' ? component : `${current}/${component}`;
    paths.add(current);
  }
}

async function readUntrackedDirectoryRoots(repositoryPath) {
  const stdout = await runGit(
    repositoryPath,
    ['ls-files', '--others', '--exclude-standard', '--directory', '-z', '--'],
    'adapter.git-failed',
  );
  const roots = new Set();
  for (const rawRecord of splitNulRecords(stdout)) {
    const value = decodeUtf8(rawRecord);
    if (!value.endsWith('/')) {
      continue;
    }
    const path = value.slice(0, -1);
    validatePortablePath(path);
    roots.add(path);
  }
  return roots;
}

async function validateNoIncludedSpecialEntries(
  repositoryPath,
  worktreeRoot,
  indexEntries,
  untrackedPaths,
) {
  const untrackedRoots = await readUntrackedDirectoryRoots(repositoryPath);
  const knownDirectories = new Set();
  for (const path of [...indexEntries.keys(), ...untrackedPaths, ...untrackedRoots]) {
    addDirectoryAncestors(knownDirectories, path);
  }
  for (const root of untrackedRoots) {
    knownDirectories.add(root);
  }

  const pending = [{absolute: worktreeRoot, relative: '', scanUntrackedSubtree: false}];
  while (pending.length > 0) {
    const directory = pending.pop();
    let entries;
    try {
      entries = await readdir(directory.absolute, {withFileTypes: true});
    } catch {
      throw new GitAdapterError('adapter.worktree-unstable');
    }
    entries.sort((left, right) => compareStrings(left.name, right.name));
    for (const entry of entries) {
      if (directory.relative === '' && entry.name === '.git') {
        continue;
      }
      const path = directory.relative === '' ? entry.name : `${directory.relative}/${entry.name}`;
      const absolute = join(directory.absolute, entry.name);
      if (entry.isDirectory()) {
        const scanUntrackedSubtree = directory.scanUntrackedSubtree || untrackedRoots.has(path);
        if (!scanUntrackedSubtree && !knownDirectories.has(path)) {
          continue;
        }
        if (scanUntrackedSubtree) {
          const ignored = await runGitPredicate(
            repositoryPath,
            ['check-ignore', '--quiet', '--no-index', '--', path],
            'adapter.git-failed',
          );
          if (ignored) {
            continue;
          }
        }
        pending.push({absolute, relative: path, scanUntrackedSubtree});
        continue;
      }
      if (entry.isFile()) {
        continue;
      }
      const ignored = await runGitPredicate(
        repositoryPath,
        ['check-ignore', '--quiet', '--no-index', '--', path],
        'adapter.git-failed',
      );
      if (!ignored) {
        validatePortablePath(path);
        if (entry.isSymbolicLink()) {
          throw new GitAdapterError('adapter.entry-symlink');
        }
        throw new GitAdapterError('adapter.worktree-nonregular');
      }
    }
  }
}

function metadataIdentity(stats) {
  return [
    stats.dev,
    stats.ino,
    stats.mode,
    stats.nlink,
    stats.size,
    stats.mtimeNs,
    stats.ctimeNs,
  ].map(String).join(':');
}

async function lstatPortablePath(worktreeRoot, path, allowMissing = false) {
  const target = resolve(worktreeRoot, path);
  const fromRoot = relative(worktreeRoot, target);
  if (fromRoot.length === 0 || isAbsolute(fromRoot) || fromRoot === '..' || fromRoot.startsWith(`..${sep}`)) {
    throw new GitAdapterError('adapter.path-invalid');
  }

  const components = path.split('/');
  let current = worktreeRoot;
  for (let index = 0; index < components.length; index += 1) {
    current = resolve(current, components[index]);
    let stats;
    try {
      stats = await lstat(current, {bigint: true});
    } catch (error) {
      if (error?.code === 'ENOENT' && allowMissing) {
        return null;
      }
      throw new GitAdapterError('adapter.worktree-unstable');
    }
    if (stats.isSymbolicLink()) {
      throw new GitAdapterError('adapter.entry-symlink');
    }
    if (index < components.length - 1 && !stats.isDirectory()) {
      throw new GitAdapterError('adapter.change-type');
    }
  }
  return {stats: await lstat(target, {bigint: true}), target};
}

async function hashRegularFile(worktreeRoot, path, objectFormat, budget) {
  const beforePath = await lstatPortablePath(worktreeRoot, path);
  if (!beforePath.stats.isFile()) {
    throw new GitAdapterError(
      beforePath.stats.isDirectory() ? 'adapter.change-type' : 'adapter.worktree-nonregular',
    );
  }
  if (beforePath.stats.size > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new GitAdapterError('adapter.worktree-byte-limit');
  }
  const canonicalTarget = await realpath(beforePath.target).catch(() => {
    throw new GitAdapterError('adapter.worktree-unstable');
  });
  if (canonicalTarget !== beforePath.target) {
    throw new GitAdapterError('adapter.entry-symlink');
  }
  const size = Number(beforePath.stats.size);
  budget.hashedBytes += size;
  if (budget.hashedBytes > budget.maxHashedBytes) {
    throw new GitAdapterError('adapter.worktree-byte-limit');
  }

  let handle;
  try {
    handle = await open(beforePath.target, fileConstants.O_RDONLY | (fileConstants.O_NOFOLLOW ?? 0));
    const beforeHandle = await handle.stat({bigint: true});
    if (!beforeHandle.isFile() || metadataIdentity(beforeHandle) !== metadataIdentity(beforePath.stats)) {
      throw new GitAdapterError('adapter.worktree-unstable');
    }

    const contentHash = createHash('sha256');
    const gitObjectHash = createHash(objectFormat);
    gitObjectHash.update(`blob ${size}\0`, 'utf8');
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let position = 0;
    while (position < size) {
      const {bytesRead} = await handle.read(buffer, 0, Math.min(buffer.length, size - position), position);
      if (bytesRead === 0) {
        throw new GitAdapterError('adapter.worktree-unstable');
      }
      const chunk = buffer.subarray(0, bytesRead);
      contentHash.update(chunk);
      gitObjectHash.update(chunk);
      position += bytesRead;
    }
    const extra = await handle.read(buffer, 0, 1, position);
    if (extra.bytesRead !== 0) {
      throw new GitAdapterError('adapter.worktree-unstable');
    }
    const afterHandle = await handle.stat({bigint: true});
    const afterPath = await lstatPortablePath(worktreeRoot, path);
    if (
      metadataIdentity(afterHandle) !== metadataIdentity(beforeHandle) ||
      metadataIdentity(afterPath.stats) !== metadataIdentity(beforePath.stats)
    ) {
      throw new GitAdapterError('adapter.worktree-unstable');
    }
    return {
      contentDigest: `sha256:${contentHash.digest('hex')}`,
      gitObjectId: gitObjectHash.digest('hex'),
      executable: (Number(beforeHandle.mode) & 0o111) !== 0,
    };
  } catch (error) {
    if (error instanceof GitAdapterError) {
      throw error;
    }
    if (error?.code === 'ELOOP') {
      throw new GitAdapterError('adapter.entry-symlink');
    }
    throw new GitAdapterError('adapter.worktree-unstable');
  } finally {
    await handle?.close().catch(() => {});
  }
}

function regularBaselineEntries(baselineEntries) {
  return new Map([...baselineEntries].filter(([, entry]) => entry.type === 'blob'));
}

function validateNoFileDirectoryChanges(baselineFiles, finalPaths) {
  const baselinePathSet = new Set(baselineFiles.keys());
  const finalPathSet = new Set(finalPaths);
  const hasFileAncestor = (paths, path) => {
    const components = path.split('/');
    components.pop();
    let ancestor = '';
    for (const component of components) {
      ancestor = ancestor === '' ? component : `${ancestor}/${component}`;
      if (paths.has(ancestor)) return true;
    }
    return false;
  };

  for (const baselinePath of baselinePathSet) {
    if (hasFileAncestor(finalPathSet, baselinePath)) {
      throw new GitAdapterError('adapter.change-type');
    }
  }
  for (const finalPath of finalPathSet) {
    if (hasFileAncestor(baselinePathSet, finalPath)) {
      throw new GitAdapterError('adapter.change-type');
    }
  }
}

async function scanWorktree(context, limits) {
  await validateIndexFlags(context.repositoryPath);
  const indexEntries = await readIndexEntries(context.repositoryPath, context.objectFormat);
  const untrackedPaths = await readUntrackedPaths(context.repositoryPath);
  await validateNoIncludedSpecialEntries(
    context.repositoryPath,
    context.worktreeRoot,
    indexEntries,
    untrackedPaths,
  );
  const finalPaths = new Set();

  for (const path of indexEntries.keys()) {
    const state = await lstatPortablePath(context.worktreeRoot, path, true);
    if (state === null) {
      continue;
    }
    if (!state.stats.isFile()) {
      throw new GitAdapterError(
        state.stats.isDirectory() ? 'adapter.change-type' : 'adapter.worktree-nonregular',
      );
    }
    finalPaths.add(path);
  }
  for (const path of untrackedPaths) {
    if (finalPaths.has(path)) {
      throw new GitAdapterError('adapter.path-duplicate');
    }
    finalPaths.add(path);
  }

  validateNoFileDirectoryChanges(context.baselineFiles, finalPaths);
  for (const baselinePath of context.baselineFiles.keys()) {
    if (!finalPaths.has(baselinePath)) {
      const state = await lstatPortablePath(context.worktreeRoot, baselinePath, true);
      if (state !== null && state.stats.isDirectory()) {
        throw new GitAdapterError('adapter.change-type');
      }
      if (state !== null && !state.stats.isFile()) {
        throw new GitAdapterError('adapter.worktree-nonregular');
      }
    }
  }

  const budget = {hashedBytes: 0, maxHashedBytes: limits.maxHashedBytes};
  const finalEntries = new Map();
  for (const path of [...finalPaths].sort(compareStrings)) {
    const hashed = await hashRegularFile(context.worktreeRoot, path, context.objectFormat, budget);
    const mode = context.coreFileMode
      ? hashed.executable
        ? '100755'
        : '100644'
      : context.baselineFiles.get(path)?.mode ?? '100644';
    finalEntries.set(path, {contentDigest: hashed.contentDigest, gitObjectId: hashed.gitObjectId, mode});
  }

  const detailedEntries = [];
  const allPaths = new Set([...context.baselineFiles.keys(), ...finalEntries.keys()]);
  for (const path of [...allPaths].sort(compareStrings)) {
    const baseline = context.baselineFiles.get(path);
    const result = finalEntries.get(path);
    if (baseline === undefined && result !== undefined) {
      detailedEntries.push({action: 'add', path, mode: result.mode, contentDigest: result.contentDigest});
    } else if (baseline !== undefined && result === undefined) {
      detailedEntries.push({action: 'delete', path});
    } else if (
      baseline !== undefined &&
      result !== undefined &&
      (baseline.mode !== result.mode || baseline.objectId !== result.gitObjectId)
    ) {
      detailedEntries.push({action: 'modify', path, mode: result.mode, contentDigest: result.contentDigest});
    }
  }
  if (detailedEntries.length > limits.maxChangedEntries) {
    throw new GitAdapterError('adapter.worktree-entry-limit');
  }
  return {detailedEntries, hashedBytes: budget.hashedBytes};
}

function resultSnapshot(baselineSnapshot, detailedEntries) {
  if (detailedEntries.length === 0) {
    return baselineSnapshot;
  }
  const preimage = {
    format: RESULT_FORMAT,
    version: CONTRACT_VERSION,
    baselineSnapshot,
    inclusionPolicy: INCLUSION_POLICY,
    entries: detailedEntries,
  };
  const digest = createHash('sha256').update(stableStringify(preimage), 'utf8').digest('hex');
  return `git-worktree:sha256:${digest}`;
}

async function resolveContext(options, requireRoot) {
  const repositoryPath = resolve(options.repositoryPath);
  const objectFormat = validateObjectFormat(parseSingleLine(
    await runGit(repositoryPath, ['rev-parse', '--show-object-format'], 'adapter.repository-unavailable'),
    'adapter.object-format',
  ));
  const isBare = parseSingleLine(
    await runGit(repositoryPath, ['rev-parse', '--is-bare-repository'], 'adapter.repository-unavailable'),
    'adapter.repository-unavailable',
  );
  if (isBare !== 'false') {
    throw new GitAdapterError(isBare === 'true' ? 'adapter.worktree-bare' : 'adapter.repository-unavailable');
  }
  const worktreeRootText = parseSingleLine(
    await runGit(repositoryPath, ['rev-parse', '--show-toplevel'], 'adapter.repository-unavailable'),
    'adapter.repository-unavailable',
  );
  const worktreeRoot = await realpath(worktreeRootText).catch(() => {
    throw new GitAdapterError('adapter.repository-unavailable');
  });
  if (requireRoot && worktreeRoot !== await realpath(repositoryPath)) {
    throw new GitAdapterError('adapter.worktree-root-required');
  }
  const baselineCommitObjectId = await resolveCommit(worktreeRoot, options.baselineRevision, objectFormat);
  const baselineTreeObjectId = await resolveTree(worktreeRoot, baselineCommitObjectId, objectFormat);
  const baselineEntries = await readAndValidateTree(worktreeRoot, baselineTreeObjectId, objectFormat);
  const coreFileModeText = parseSingleLine(
    await runGit(worktreeRoot, ['config', '--bool', '--get', 'core.filemode'], 'adapter.git-failed'),
    'adapter.git-failed',
  );
  if (coreFileModeText !== 'true' && coreFileModeText !== 'false') {
    throw new GitAdapterError('adapter.git-failed');
  }
  return {
    baselineCommitObjectId,
    baselineFiles: regularBaselineEntries(baselineEntries),
    baselineTreeObjectId,
    coreFileMode: coreFileModeText === 'true',
    objectFormat,
    repositoryPath: worktreeRoot,
    worktreeRoot,
  };
}

async function capture(options, testControls = {}, requireRoot = false) {
  validateArguments(options);
  const limits = testControls.limits ?? DEFAULT_LIMITS;
  validateLimits(limits);
  const context = await resolveContext(options, requireRoot);
  const baselineSnapshot = snapshotId(context.objectFormat, context.baselineTreeObjectId);
  const first = await scanWorktree(context, limits);
  await testControls.betweenScans?.();
  const second = await scanWorktree(context, limits);
  if (stableStringify(first) !== stableStringify(second)) {
    throw new GitAdapterError('adapter.worktree-unstable');
  }
  if (requireRoot && context.baselineCommitObjectId !== await resolveCommit(context.worktreeRoot, 'HEAD', context.objectFormat)) {
    throw new GitAdapterError('adapter.worktree-unstable');
  }
  const snapshot = resultSnapshot(baselineSnapshot, second.detailedEntries);
  const changes = second.detailedEntries.map(({action, path}) => ({action, path}));

  return canonicalize({
    version: CONTRACT_VERSION,
    provider: PROVIDER,
    captureMode: CAPTURE_MODE,
    repositoryState: {version: CONTRACT_VERSION, baselineSnapshot, resultSnapshot: snapshot},
    changeSet: {
      version: CONTRACT_VERSION,
      baselineSnapshot,
      resultSnapshot: snapshot,
      changes,
      evidence: [],
    },
    provenance: {
      version: CONTRACT_VERSION,
      provider: PROVIDER,
      objectFormat: context.objectFormat,
      baseline: {
        commitObjectId: context.baselineCommitObjectId,
        treeObjectId: context.baselineTreeObjectId,
      },
      result: {
        format: RESULT_FORMAT,
        inclusionPolicy: INCLUSION_POLICY,
        detailedEntries: second.detailedEntries,
      },
    },
  });
}

/**
 * Capture the final filesystem working tree relative to an immutable baseline commit/tree.
 *
 * @param {{repositoryPath: string, baselineRevision: string}} options
 * @returns {Promise<object>} Portable version-1 Git working-tree capture envelope.
 */
export async function captureGitWorktreeTransition(options) {
  try {
    return await capture(options);
  } catch (error) {
    throw asGitAdapterError(error);
  }
}

/** Capture HEAD only at the explicitly selected worktree root. */
export async function captureGitWorktreeRoot(repositoryPath) {
  try {
    return await capture({repositoryPath, baselineRevision: 'HEAD'}, {}, true);
  } catch (error) {
    throw asGitAdapterError(error);
  }
}

// Deliberately absent from the package index and public options. Isolated tests use this
// seam to force a between-pass mutation and exercise safe configured limits.
export async function captureGitWorktreeTransitionForTest(options, testControls) {
  try {
    return await capture(options, testControls, testControls?.requireRoot === true);
  } catch (error) {
    throw asGitAdapterError(error);
  }
}

export const WORKTREE_CAPTURE_CONSTANTS_FOR_TEST = Object.freeze({
  defaultLimits: DEFAULT_LIMITS,
  inclusionPolicy: INCLUSION_POLICY,
  resultFormat: RESULT_FORMAT,
});
