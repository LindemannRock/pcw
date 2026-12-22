/** @copyright Copyright (c) 2026 LindemannRock */
import {resolve} from 'node:path';
import {TextDecoder} from 'node:util';

import {
  canonicalize,
  compareStrings,
  getPathError,
} from '@proof-carrying-workflows/kernel';

import {GitAdapterError, asGitAdapterError} from './errors.mjs';
import {runGit} from './git-runner.mjs';

const CONTRACT_VERSION = '1';
const PROVIDER = 'git';
const CAPTURE_MODE = 'committed-revisions';
const REVISION_MAX_LENGTH = 1024;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u;
const OBJECT_FORMAT_LENGTHS = Object.freeze({sha1: 40, sha256: 64});
const UTF8_DECODER = new TextDecoder('utf-8', {fatal: true});

export function validateCommittedCaptureArguments(options) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new GitAdapterError('adapter.argument-invalid');
  }

  const keys = Object.keys(options).sort();
  if (
    keys.length !== 3 ||
    keys[0] !== 'baselineRevision' ||
    keys[1] !== 'repositoryPath' ||
    keys[2] !== 'resultRevision'
  ) {
    throw new GitAdapterError('adapter.argument-invalid');
  }

  if (
    typeof options.repositoryPath !== 'string' ||
    options.repositoryPath.length === 0 ||
    CONTROL_CHARACTERS.test(options.repositoryPath)
  ) {
    throw new GitAdapterError('adapter.argument-invalid');
  }

  for (const revision of [options.baselineRevision, options.resultRevision]) {
    if (
      typeof revision !== 'string' ||
      revision.length === 0 ||
      revision.length > REVISION_MAX_LENGTH ||
      CONTROL_CHARACTERS.test(revision)
    ) {
      throw new GitAdapterError('adapter.argument-invalid');
    }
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

function validateObjectId(value, objectFormat) {
  const length = OBJECT_FORMAT_LENGTHS[objectFormat];
  if (length === undefined || value.length !== length || !/^[0-9a-f]+$/u.test(value)) {
    throw new GitAdapterError('adapter.object-id');
  }

  return value;
}

export async function resolveCommit(repositoryPath, revision, objectFormat) {
  const stdout = await runGit(
    repositoryPath,
    ['rev-parse', '--verify', '--end-of-options', `${revision}^{commit}`],
    'adapter.revision-unresolved',
  );

  return validateObjectId(parseSingleLine(stdout, 'adapter.object-id'), objectFormat);
}

export async function resolveTree(repositoryPath, commitObjectId, objectFormat) {
  const stdout = await runGit(
    repositoryPath,
    ['rev-parse', '--verify', '--end-of-options', `${commitObjectId}^{tree}`],
    'adapter.git-failed',
  );

  return validateObjectId(parseSingleLine(stdout, 'adapter.object-id'), objectFormat);
}

export function splitNulRecords(buffer) {
  if (buffer.length === 0) {
    return [];
  }

  if (buffer[buffer.length - 1] !== 0) {
    throw new GitAdapterError('adapter.git-failed');
  }

  const records = [];
  let start = 0;
  for (let index = 0; index < buffer.length; index += 1) {
    if (buffer[index] === 0) {
      records.push(buffer.subarray(start, index));
      start = index + 1;
    }
  }

  return records;
}

export function validatePortablePath(path) {
  if (getPathError(path) !== null) {
    throw new GitAdapterError('adapter.path-invalid');
  }
}

function validateTreeEntry(mode, type) {
  if (mode === '120000' && type === 'blob') {
    throw new GitAdapterError('adapter.entry-symlink');
  }

  if (mode === '160000' && type === 'commit') {
    throw new GitAdapterError('adapter.entry-gitlink');
  }

  if (
    !(
      (mode === '040000' && type === 'tree') ||
      ((mode === '100644' || mode === '100755') && type === 'blob')
    )
  ) {
    throw new GitAdapterError('adapter.entry-unsupported');
  }
}

export async function readAndValidateTree(repositoryPath, treeObjectId, objectFormat) {
  const stdout = await runGit(
    repositoryPath,
    ['ls-tree', '-r', '-t', '-z', '--full-tree', treeObjectId, '--'],
    'adapter.git-failed',
  );
  const entries = new Map();

  for (const rawRecord of splitNulRecords(stdout)) {
    const record = decodeUtf8(rawRecord);
    const match = /^([0-7]{6}) (blob|commit|tree) ([0-9a-f]+)\t([\s\S]+)$/u.exec(record);
    if (match === null) {
      throw new GitAdapterError('adapter.entry-unsupported');
    }

    const [, mode, type, objectId, path] = match;
    validateObjectId(objectId, objectFormat);
    validatePortablePath(path);
    validateTreeEntry(mode, type);

    if (entries.has(path)) {
      throw new GitAdapterError('adapter.path-duplicate');
    }
    entries.set(path, {mode, objectId, type});
  }

  return entries;
}

function validateNoTypeChanges(baselineEntries, resultEntries) {
  for (const [path, baselineEntry] of baselineEntries) {
    const resultEntry = resultEntries.get(path);
    if (resultEntry !== undefined && baselineEntry.type !== resultEntry.type) {
      throw new GitAdapterError('adapter.change-type');
    }
  }
}

function validateRawModes(action, oldMode, newMode) {
  const regularModes = new Set(['100644', '100755']);
  if (action === 'A' && oldMode === '000000' && regularModes.has(newMode)) {
    return;
  }
  if (action === 'D' && regularModes.has(oldMode) && newMode === '000000') {
    return;
  }
  if (action === 'M' && regularModes.has(oldMode) && regularModes.has(newMode)) {
    return;
  }

  throw new GitAdapterError('adapter.change-type');
}

function normalizeAction(status) {
  if (status === 'A') {
    return 'add';
  }
  if (status === 'D') {
    return 'delete';
  }
  if (status === 'M') {
    return 'modify';
  }
  if (status === 'T') {
    throw new GitAdapterError('adapter.change-type');
  }
  if (status === 'U') {
    throw new GitAdapterError('adapter.change-status-unmerged');
  }

  throw new GitAdapterError('adapter.change-status-unknown');
}

function validateChangeAgainstTrees(path, action, baselineEntries, resultEntries) {
  const before = baselineEntries.get(path);
  const after = resultEntries.get(path);
  const beforeRegular = before?.type === 'blob';
  const afterRegular = after?.type === 'blob';

  if (
    (action === 'add' && !beforeRegular && afterRegular) ||
    (action === 'delete' && beforeRegular && !afterRegular) ||
    (action === 'modify' && beforeRegular && afterRegular)
  ) {
    return;
  }

  throw new GitAdapterError('adapter.transition-inconsistent');
}

async function readChanges(
  repositoryPath,
  baselineTreeObjectId,
  resultTreeObjectId,
  objectFormat,
  baselineEntries,
  resultEntries,
) {
  if (baselineTreeObjectId === resultTreeObjectId) {
    return [];
  }

  const objectIdLength = OBJECT_FORMAT_LENGTHS[objectFormat];
  const stdout = await runGit(
    repositoryPath,
    [
      'diff-tree',
      '-r',
      '--raw',
      '-z',
      '--no-commit-id',
      '--no-renames',
      '--no-ext-diff',
      '--no-textconv',
      `--abbrev=${objectIdLength}`,
      baselineTreeObjectId,
      resultTreeObjectId,
      '--',
    ],
    'adapter.git-failed',
  );
  const records = splitNulRecords(stdout);
  const changes = [];
  const paths = new Set();

  if (records.length % 2 !== 0) {
    throw new GitAdapterError('adapter.git-failed');
  }

  for (let index = 0; index < records.length; index += 2) {
    const header = decodeUtf8(records[index]);
    const path = decodeUtf8(records[index + 1]);
    const match = /^:([0-7]{6}) ([0-7]{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z][0-9]*)$/u.exec(header);
    if (match === null) {
      throw new GitAdapterError('adapter.change-status-unknown');
    }

    const [, oldMode, newMode, oldObjectId, newObjectId, rawStatus] = match;
    const status = rawStatus[0];
    const action = normalizeAction(status);
    if (rawStatus.length !== 1) {
      throw new GitAdapterError('adapter.change-status-unknown');
    }
    validateObjectId(oldObjectId, objectFormat);
    validateObjectId(newObjectId, objectFormat);
    validateRawModes(status, oldMode, newMode);
    validatePortablePath(path);

    if (paths.has(path)) {
      throw new GitAdapterError('adapter.change-duplicate');
    }
    paths.add(path);

    validateChangeAgainstTrees(path, action, baselineEntries, resultEntries);
    changes.push({action, path});
  }

  changes.sort(
    (left, right) =>
      compareStrings(left.path, right.path) || compareStrings(left.action, right.action),
  );

  if (changes.length === 0) {
    throw new GitAdapterError('adapter.transition-inconsistent');
  }

  return changes;
}

export function snapshotId(objectFormat, treeObjectId) {
  return `git-tree:${objectFormat}:${treeObjectId}`;
}

/**
 * @typedef {object} CaptureGitTransitionOptions
 * @property {string} repositoryPath Explicit normal or bare repository path.
 * @property {string} baselineRevision Caller-selected baseline revision.
 * @property {string} resultRevision Caller-selected result revision.
 */

/**
 * @typedef {'add'|'modify'|'delete'} GitChangeAction
 */

/**
 * @typedef {object} GitChange
 * @property {GitChangeAction} action
 * @property {string} path
 */

/**
 * @typedef {object} GitEndpointProvenance
 * @property {string} commitObjectId
 * @property {string} treeObjectId
 */

/**
 * @typedef {object} GitCaptureEnvelope
 * @property {'1'} version
 * @property {'git'} provider
 * @property {'committed-revisions'} captureMode
 * @property {{version: '1', baselineSnapshot: string, resultSnapshot: string}} repositoryState
 * @property {{version: '1', baselineSnapshot: string, resultSnapshot: string, changes: GitChange[], evidence: []}} changeSet
 * @property {{version: '1', provider: 'git', objectFormat: 'sha1'|'sha256', baseline: GitEndpointProvenance, result: GitEndpointProvenance}} provenance
 */

/**
 * Capture an immutable committed-revision transition.
 *
 * @param {CaptureGitTransitionOptions} options
 * @returns {Promise<GitCaptureEnvelope>} Portable version-1 Git capture envelope.
 * @throws {GitAdapterError} A deterministic structured capture error.
 */
export async function captureGitTransition(options) {
  try {
    validateCommittedCaptureArguments(options);
    const repositoryPath = resolve(options.repositoryPath);
    const formatStdout = await runGit(
      repositoryPath,
      ['rev-parse', '--show-object-format'],
      'adapter.repository-unavailable',
    );
    const objectFormat = parseSingleLine(formatStdout, 'adapter.object-format');
    if (!Object.hasOwn(OBJECT_FORMAT_LENGTHS, objectFormat)) {
      throw new GitAdapterError('adapter.object-format');
    }

    const baselineCommitObjectId = await resolveCommit(
      repositoryPath,
      options.baselineRevision,
      objectFormat,
    );
    const resultCommitObjectId = await resolveCommit(
      repositoryPath,
      options.resultRevision,
      objectFormat,
    );
    const baselineTreeObjectId = await resolveTree(
      repositoryPath,
      baselineCommitObjectId,
      objectFormat,
    );
    const resultTreeObjectId = await resolveTree(
      repositoryPath,
      resultCommitObjectId,
      objectFormat,
    );
    const baselineEntries = await readAndValidateTree(
      repositoryPath,
      baselineTreeObjectId,
      objectFormat,
    );
    const resultEntries = await readAndValidateTree(
      repositoryPath,
      resultTreeObjectId,
      objectFormat,
    );
    validateNoTypeChanges(baselineEntries, resultEntries);
    const changes = await readChanges(
      repositoryPath,
      baselineTreeObjectId,
      resultTreeObjectId,
      objectFormat,
      baselineEntries,
      resultEntries,
    );
    const baselineSnapshot = snapshotId(objectFormat, baselineTreeObjectId);
    const resultSnapshot = snapshotId(objectFormat, resultTreeObjectId);

    return canonicalize({
      version: CONTRACT_VERSION,
      provider: PROVIDER,
      captureMode: CAPTURE_MODE,
      repositoryState: {
        version: CONTRACT_VERSION,
        baselineSnapshot,
        resultSnapshot,
      },
      changeSet: {
        version: CONTRACT_VERSION,
        baselineSnapshot,
        resultSnapshot,
        changes,
        evidence: [],
      },
      provenance: {
        version: CONTRACT_VERSION,
        provider: PROVIDER,
        objectFormat,
        baseline: {
          commitObjectId: baselineCommitObjectId,
          treeObjectId: baselineTreeObjectId,
        },
        result: {
          commitObjectId: resultCommitObjectId,
          treeObjectId: resultTreeObjectId,
        },
      },
    });
  } catch (error) {
    throw asGitAdapterError(error);
  }
}
