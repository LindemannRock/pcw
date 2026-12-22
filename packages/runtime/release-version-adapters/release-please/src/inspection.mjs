/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {lstat, readFile, realpath} from 'node:fs/promises';
import {isAbsolute, relative, resolve, sep} from 'node:path';
import {promisify, TextDecoder} from 'node:util';

import {captureGitWorktreeTransition} from '@proof-carrying-workflows/git-adapter';
import {
  RELEASE_VERSION_CANDIDATE_FORMAT,
  RELEASE_VERSION_CONTRACT_VERSION,
  digestReleaseVersionRecord,
  validateReleaseVersionCandidate,
} from '@proof-carrying-workflows/release-version-resolution';

import {RELEASE_PLEASE_INPUT_FORMAT, RELEASE_PLEASE_INPUT_VERSION} from './constants.mjs';
import {
  normalizeRelevantWorkingTreeSelectors,
  sha256,
  validateReleasePleaseInput,
  validateReleasePleaseSelection,
} from './contracts.mjs';
import {ReleasePleaseAdapterError} from './errors.mjs';

const execFileAsync = promisify(execFile);
const MAX_BUFFER = 16 * 1024 * 1024;
const UTF8 = new TextDecoder('utf-8', {fatal: true});

function fail(code) { throw new ReleasePleaseAdapterError(code); }
function gitEnvironment() {
  const environment = {};
  for (const [key, value] of Object.entries(process.env)) if (!key.toUpperCase().startsWith('GIT_')) environment[key] = value;
  return {...environment, GIT_ALLOW_PROTOCOL: '', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_SYSTEM: '/dev/null', GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat', GIT_PROTOCOL_FROM_USER: '0', GIT_TERMINAL_PROMPT: '0', LANG: 'C', LC_ALL: 'C', PAGER: 'cat'};
}
async function git(repositoryPath, args, code = 'repository.git-failed') {
  try {
    const {stdout} = await execFileAsync('git', ['--no-pager', '--no-replace-objects', '--no-optional-locks', '-c', 'core.hooksPath=', '-c', 'diff.external=', '-C', repositoryPath, ...args], {encoding: null, env: gitEnvironment(), maxBuffer: MAX_BUFFER, timeout: 15_000, windowsHide: true});
    return stdout;
  } catch { fail(code); }
}
async function gitPredicate(repositoryPath, args) {
  try { await git(repositoryPath, args); return true; } catch (error) { if (error.code === 'repository.git-failed') return false; throw error; }
}
function line(buffer, code) {
  const value = decodeUtf8(buffer, code).trim();
  if (value.length === 0 || value.includes('\n') || value.includes('\r')) fail(code);
  return value;
}
function validateRelativePath(value, code) {
  if (typeof value !== 'string' || value.length === 0 || /[\u0000-\u001f\u007f]/u.test(value) || isAbsolute(value) || value.includes('\\') || value.split('/').some((part) => part === '' || part === '.' || part === '..')) fail(code);
  return value;
}
async function readBoundFile(root, path, code) {
  validateRelativePath(path, code);
  const absolute = resolve(root, path);
  const relativePath = relative(root, absolute);
  if (relativePath === '..' || relativePath.startsWith(`..${sep}`)) fail(code);
  let stats;
  try { stats = await lstat(absolute); } catch { fail(code); }
  if (!stats.isFile() || stats.isSymbolicLink()) fail(code);
  let bytes;
  try { bytes = await readFile(absolute); } catch { fail(code); }
  return {path, size: bytes.length, digest: sha256(bytes), bytes};
}
function matchGlob(pattern, path) {
  let expression = '';
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];
    if (character === '*' && pattern[index + 1] === '*') {
      if (pattern[index + 2] === '/') { expression += '(?:[^/]+/)*'; index += 2; }
      else { expression += '.*'; index += 1; }
    } else if (character === '*') expression += '[^/]*';
    else if (character === '?') expression += '[^/]';
    else expression += character.replace(/[.+^${}()|[\]\\]/gu, '\\$&');
  }
  return new RegExp(`^${expression}$`, 'u').test(path);
}
function matchesSelector(selector, path) {
  if (selector.type === 'literal') return selector.pattern === path;
  if (selector.type === 'glob') return matchGlob(selector.pattern, path);
  fail('inspection.selector');
}
function decodeUtf8(buffer, code) {
  try { return UTF8.decode(buffer); } catch { fail(code); }
}
async function commitData(repositoryPath, id) {
  const bytes = await git(repositoryPath, ['cat-file', 'commit', id]);
  const separator = bytes.indexOf(Buffer.from('\n\n'));
  if (separator < 0) fail('repository.commit-invalid');
  const headers = decodeUtf8(bytes.subarray(0, separator), 'repository.commit-invalid').split('\n');
  const parentIds = headers.filter((value) => value.startsWith('parent ')).map((value) => value.slice(7));
  const message = decodeUtf8(bytes.subarray(separator + 2), 'repository.commit-invalid');
  return {id, parentIds, message, messageDigest: sha256(message)};
}
function selectedConfig(config, component) {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) fail('configuration.json-invalid');
  if (config.packages === undefined) return config;
  if (config.packages === null || typeof config.packages !== 'object' || Array.isArray(config.packages) || config.packages[component] === undefined) fail('configuration.component-missing');
  return {root: Object.fromEntries(Object.entries(config).filter(([key]) => key !== 'packages')), package: config.packages[component]};
}

async function hardenedWorkingTreeObservation(captureWorkingTree, root, head, headTree, objectFormat) {
  let observation;
  try {
    observation = await captureWorkingTree({repositoryPath: root, baselineRevision: head});
  } catch { fail('repository.working-tree-observation-failed'); }
  const baselineSnapshot = `git-tree:${objectFormat}:${headTree}`;
  if (
    observation?.version !== '1' ||
    observation?.provider !== 'git' ||
    observation?.captureMode !== 'working-tree' ||
    observation?.repositoryState?.baselineSnapshot !== baselineSnapshot ||
    observation?.changeSet?.baselineSnapshot !== baselineSnapshot ||
    observation?.changeSet?.resultSnapshot !== observation?.repositoryState?.resultSnapshot ||
    observation?.provenance?.objectFormat !== objectFormat ||
    observation?.provenance?.baseline?.commitObjectId !== head ||
    observation?.provenance?.baseline?.treeObjectId !== headTree ||
    !Array.isArray(observation?.changeSet?.changes) ||
    !Array.isArray(observation?.provenance?.result?.detailedEntries)
  ) fail('repository.working-tree-observation-mismatch');
  return observation;
}

async function inspect(options, captureWorkingTree) {
  const {repositoryPath, selection, officialTool, releaseBoundaryRevision, configPath, manifestPath, releaseAs, relevantWorkingTreeSelectors, versionPolicyDigest} = options;
  const normalizedSelection = validateReleasePleaseSelection(selection);
  if (typeof repositoryPath !== 'string' || repositoryPath.length === 0 || !Array.isArray(relevantWorkingTreeSelectors)) fail('inspection.arguments');
  const normalizedSelectors = normalizeRelevantWorkingTreeSelectors(relevantWorkingTreeSelectors);
  let root;
  try { root = await realpath(repositoryPath); } catch { fail('repository.invalid'); }
  const top = line(await git(root, ['rev-parse', '--show-toplevel']), 'repository.invalid');
  if (await realpath(top) !== root) fail('repository.not-root');
  const objectFormat = line(await git(root, ['rev-parse', '--show-object-format']), 'repository.object-format');
  const head = line(await git(root, ['rev-parse', '--verify', 'HEAD^{commit}']), 'repository.head');
  const boundary = line(await git(root, ['rev-parse', '--verify', '--end-of-options', `${releaseBoundaryRevision}^{commit}`]), 'repository.boundary');
  if (!(await gitPredicate(root, ['merge-base', '--is-ancestor', boundary, head]))) fail('repository.boundary-not-ancestor');
  const [headTree, boundaryTree] = await Promise.all([
    git(root, ['rev-parse', '--verify', `${head}^{tree}`]).then((value) => line(value, 'repository.tree')),
    git(root, ['rev-parse', '--verify', `${boundary}^{tree}`]).then((value) => line(value, 'repository.tree')),
  ]);
  const workingTreeObservation = await hardenedWorkingTreeObservation(captureWorkingTree, root, head, headTree, objectFormat);
  const gitWorkingTreeObservationDigest = digestReleaseVersionRecord(workingTreeObservation);
  const [idsBuffer, configFile, manifestFile, boundaryManifestBytes] = await Promise.all([
    git(root, ['rev-list', '--reverse', '--topo-order', `${boundary}..${head}`]),
    readBoundFile(root, configPath, 'configuration.file-invalid'),
    readBoundFile(root, manifestPath, 'manifest.file-invalid'),
    git(root, ['show', `${boundary}:${validateRelativePath(manifestPath, 'manifest.file-invalid')}`], 'manifest.boundary-file-invalid'),
  ]);
  const commitIds = idsBuffer.toString('utf8').trim().split('\n').filter(Boolean);
  const commits = [];
  for (const commitId of commitIds) commits.push(await commitData(root, commitId));
  let config;
  let manifest;
  let boundaryManifest;
  try { config = JSON.parse(configFile.bytes.toString('utf8')); } catch { fail('configuration.json-invalid'); }
  try { manifest = JSON.parse(manifestFile.bytes.toString('utf8')); } catch { fail('manifest.json-invalid'); }
  try { boundaryManifest = JSON.parse(boundaryManifestBytes.toString('utf8')); } catch { fail('manifest.boundary-json-invalid'); }
  const currentVersion = boundaryManifest?.[normalizedSelection.component];
  if (typeof currentVersion !== 'string') fail('manifest.component-missing');
  if (typeof manifest?.[normalizedSelection.component] !== 'string') fail('manifest.component-missing');
  const behavior = selectedConfig(config, normalizedSelection.component);
  const relevantUncommittedPaths = workingTreeObservation.changeSet.changes
    .map(({path}) => path)
    .filter((path) => path === configPath || path === manifestPath || normalizedSelectors.some((selector) => matchesSelector(selector, path)))
    .sort();
  const relevantPathSet = new Set(relevantUncommittedPaths);
  const relevantWorkingTreeEntries = workingTreeObservation.provenance.result.detailedEntries.filter(({path}) => relevantPathSet.has(path));
  const sanitizedCommits = commits.map(({id, parentIds, messageDigest}) => ({id, parentIds, messageDigest}));
  const commitRangeDigest = digestReleaseVersionRecord(sanitizedCommits);
  const workingStateDigest = digestReleaseVersionRecord(relevantWorkingTreeEntries);
  const confirmedWorkingTreeObservation = await hardenedWorkingTreeObservation(captureWorkingTree, root, head, headTree, objectFormat);
  if (digestReleaseVersionRecord(confirmedWorkingTreeObservation) !== gitWorkingTreeObservationDigest) fail('repository.working-tree-observation-mismatch');
  const finalHead = line(await git(root, ['rev-parse', '--verify', 'HEAD^{commit}']), 'repository.head');
  const finalHeadTree = line(await git(root, ['rev-parse', '--verify', `${finalHead}^{tree}`]), 'repository.tree');
  if (finalHead !== head || finalHeadTree !== headTree) fail('repository.working-tree-observation-mismatch');
  const configuration = {path: configFile.path, size: configFile.size, digest: configFile.digest};
  const manifestRecord = {path: manifestFile.path, size: manifestFile.size, digest: manifestFile.digest, boundarySize: boundaryManifestBytes.length, boundaryDigest: sha256(boundaryManifestBytes)};
  const preimage = {
    format: RELEASE_PLEASE_INPUT_FORMAT,
    version: RELEASE_PLEASE_INPUT_VERSION,
    selectionDigest: digestReleaseVersionRecord(normalizedSelection),
    expectedTool: officialTool,
    currentVersion,
    releaseBoundary: {revision: boundary, snapshot: `git-tree:${objectFormat}:${boundaryTree}`},
    candidateSnapshot: {revision: head, tree: `git-tree:${objectFormat}:${headTree}`, workingStateDigest},
    commits,
    commitRangeDigest,
    configuration,
    manifest: manifestRecord,
    component: normalizedSelection.component,
    versioningBehaviorDigest: digestReleaseVersionRecord(behavior),
    releaseAs,
    gitWorkingTreeObservationDigest,
    relevantWorkingTreeSelectors: normalizedSelectors,
    relevantWorkingTreeSelectorDigest: digestReleaseVersionRecord(normalizedSelectors),
    relevantUncommittedPaths,
  };
  const input = validateReleasePleaseInput({...preimage, inputDigest: digestReleaseVersionRecord(preimage)});
  const candidate = validateReleaseVersionCandidate({
    format: RELEASE_VERSION_CANDIDATE_FORMAT,
    version: RELEASE_VERSION_CONTRACT_VERSION,
    currentVersion,
    releaseBoundary: input.releaseBoundary,
    candidateSnapshot: input.candidateSnapshot,
    commitRange: {count: sanitizedCommits.length, digest: commitRangeDigest, commits: sanitizedCommits},
    dependencies: [
      {kind: 'component-mapping', digest: digestReleaseVersionRecord({component: input.component, boundaryManifest: input.manifest.boundaryDigest, candidateManifest: input.manifest.digest})},
      {kind: 'git-working-tree-observation', digest: input.gitWorkingTreeObservationDigest},
      {kind: 'release-configuration', digest: input.configuration.digest},
      {kind: 'release-manifest', digest: input.manifest.digest},
      {kind: 'released-version-source', digest: input.manifest.boundaryDigest},
      {kind: 'release-mechanism-tool', digest: digestReleaseVersionRecord(input.expectedTool)},
      {kind: 'release-override', digest: digestReleaseVersionRecord(input.releaseAs)},
      {kind: 'relevant-working-tree-selector-policy', digest: input.relevantWorkingTreeSelectorDigest},
      {kind: 'version-policy', digest: versionPolicyDigest},
    ].sort((left, right) => left.kind.localeCompare(right.kind, 'en')),
  });
  return {input, candidate};
}

export async function inspectReleasePleaseCandidate(options) {
  return inspect(options, captureGitWorktreeTransition);
}

// Deliberately absent from the package index. Package-local tests inject only the
// hardened Git adapter's own mutation seam to verify cross-package failure behavior.
export async function inspectReleasePleaseCandidateForTest(options, captureWorkingTree) {
  if (typeof captureWorkingTree !== 'function') fail('inspection.test-capture');
  return inspect(options, captureWorkingTree);
}
