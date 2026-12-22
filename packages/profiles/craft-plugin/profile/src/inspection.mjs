/** @copyright Copyright (c) 2026 LindemannRock */
import {constants as fsConstants} from 'node:fs';
import {lstat, open, realpath, readdir} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {isAbsolute, join, relative, resolve, sep} from 'node:path';
import {promisify} from 'node:util';
import {captureGitWorktreeTransition} from '@proof-carrying-workflows/git-adapter';
import {canonicalize, compareStrings} from '@proof-carrying-workflows/kernel';
import {MAX_RECORD_BYTES, REPORT_FORMAT, VERSION} from './constants.mjs';
import {computeAdoptionConfigDigest, digestRecord, validateAdoptionConfig, validateAdoptionReport, verifyRecipeCommitmentsAgainstReport} from './contracts.mjs';
import {CraftProfileError, asCraftProfileError} from './errors.mjs';

const execFileAsync = promisify(execFile);
const RECORD_KINDS = Object.freeze([
  ['audit-legacy', ['audit', 'legacy']],
  ['audit-post-release', ['audit', 'postRelease']],
  ['audit-pre-release', ['audit', 'preRelease']],
  ['documentation-status', ['documentation', 'status']],
  ['documentation-source-inventory', ['documentation', 'sourceInventory']],
  ['localization-status', ['localization', 'status']],
  ['plan', ['planning', 'plan']],
  ['release-checklist', ['release', 'checklist']],
  ['todo', ['planning', 'todo']],
]);

function controlledGitEnvironment(inheritedEnvironment, platform) {
  const environment = {};
  for (const [key, value] of Object.entries(inheritedEnvironment)) {
    if (!key.toUpperCase().startsWith('GIT_')) environment[key] = value;
  }
  const nullDevice = platform === 'win32' ? 'NUL' : '/dev/null';
  return {
    ...environment,
    GIT_ALLOW_PROTOCOL: '',
    GIT_ATTR_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: nullDevice,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_SYSTEM: nullDevice,
    GIT_NO_LAZY_FETCH: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_PAGER: 'cat',
    GIT_PROTOCOL_FROM_USER: '0',
    GIT_TERMINAL_PROMPT: '0',
    LANG: 'C',
    LC_ALL: 'C',
    PAGER: 'cat',
  };
}

function isInside(parent, candidate) {
  const value = relative(parent, candidate);
  return value !== '' && !isAbsolute(value) && value !== '..' && !value.startsWith(`..${sep}`);
}

async function canonicalDirectory(path, code) {
  if (typeof path !== 'string' || !isAbsolute(path) || resolve(path) !== path) throw new CraftProfileError(code);
  const stats = await lstat(path).catch(() => null);
  if (stats === null || !stats.isDirectory() || stats.isSymbolicLink()) throw new CraftProfileError(code);
  const canonical = await realpath(path).catch(() => null);
  if (canonical !== path) throw new CraftProfileError(code);
  return path;
}

function targetRelativePath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.startsWith('/') || value.includes('\\')) throw new CraftProfileError('target.path-invalid');
  if (value.split('/').some((part) => part === '' || part === '.' || part === '..')) throw new CraftProfileError('target.path-invalid');
  return value;
}

async function git(target, args, code) {
  try {
    return await execFileAsync('git', [
      '--no-pager',
      '--no-replace-objects',
      '--no-optional-locks',
      '-c',
      'core.hooksPath=',
      '-c',
      'diff.external=',
      '-C',
      target,
      ...args,
    ], {
      encoding: 'utf8',
      env: controlledGitEnvironment(process.env, process.platform),
      maxBuffer: 16 * 1024 * 1024,
      timeout: 15_000,
      windowsHide: true,
    });
  } catch {
    throw new CraftProfileError(code);
  }
}

async function gitPredicate(target, args, code) {
  try {
    await execFileAsync('git', [
      '--no-pager', '--no-replace-objects', '--no-optional-locks',
      '-c', 'core.hooksPath=', '-c', 'diff.external=', '-C', target, ...args,
    ], {
      env: controlledGitEnvironment(process.env, process.platform),
      maxBuffer: 16 * 1024 * 1024,
      timeout: 15_000,
      windowsHide: true,
    });
    return true;
  } catch (error) {
    if (error.code === 1) return false;
    throw new CraftProfileError(code);
  }
}

async function readRegularFile(target, portablePath, {required, maxBytes = MAX_RECORD_BYTES}) {
  const path = join(target, ...portablePath.split('/'));
  if (!isInside(target, path)) throw new CraftProfileError('target.file-unsafe');
  const stats = await lstat(path).catch(() => null);
  if (stats === null) {
    if (required) throw new CraftProfileError('target.file-missing');
    return null;
  }
  if (!stats.isFile() || stats.isSymbolicLink() || stats.size > maxBytes) throw new CraftProfileError('target.file-unsafe');
  if (await realpath(path).catch(() => null) !== path) throw new CraftProfileError('target.file-unsafe');
  let handle;
  try {
    handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    const before = await handle.stat();
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (!before.isFile() || before.size !== stats.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new CraftProfileError('target.file-unstable');
    return bytes;
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function ignored(target, path) {
  return gitPredicate(target, ['check-ignore', '--quiet', '--no-index', '--', path], 'target.git-ignore-failed');
}

function regexForGlob(pattern) {
  let source = '^';
  const segments = pattern.split('/');
  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex += 1) {
    const segment = segments[segmentIndex];
    if (segment === '**') {
      if (segmentIndex === segments.length - 1) source += `${segmentIndex > 0 ? '/' : ''}.*`;
      else source += `${segmentIndex > 0 ? '/' : ''}(?:[^/]+/)*`;
      continue;
    }
    if (segmentIndex > 0 && segments[segmentIndex - 1] !== '**') source += '/';
    for (const character of segment) {
      if (character === '*') source += '[^/]*';
      else if (character === '?') source += '[^/]';
      else source += character.replace(/[\\^$+.()|{}\[\]]/gu, '\\$&');
    }
  }
  return new RegExp(`${source}$`, 'u');
}

function selected(path, selectors) {
  return selectors.some(({type, pattern}) => type === 'literal' ? path === pattern : regexForGlob(pattern).test(path));
}

async function listedGitFiles(target) {
  const {stdout} = await git(target, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--'], 'target.git-list-failed');
  return stdout.split('\u0000').filter(Boolean).sort();
}

async function candidateFiles(target) {
  const files = [];
  const pending = [{absolute: target, portable: ''}];
  while (pending.length > 0) {
    const directory = pending.pop();
    const entries = await readdir(directory.absolute, {withFileTypes: true}).catch(() => { throw new CraftProfileError('target.inventory-failed'); });
    entries.sort((left, right) => compareStrings(left.name, right.name));
    for (const entry of entries) {
      if (directory.portable === '' && entry.name === '.git') continue;
      const portable = directory.portable === '' ? entry.name : `${directory.portable}/${entry.name}`;
      const absolute = join(directory.absolute, entry.name);
      if (entry.isSymbolicLink()) {
        files.push({portable, unsafe: true});
      } else if (entry.isDirectory()) {
        pending.push({absolute, portable});
      } else if (entry.isFile()) files.push({portable, unsafe: false});
      if (files.length + pending.length > 100_000) throw new CraftProfileError('target.inventory-limit');
    }
  }
  return files.sort((left, right) => compareStrings(left.portable, right.portable));
}

async function recordInventory(target, config) {
  const canonical = [];
  for (const [kind, [group, name]] of RECORD_KINDS) {
    const path = config.records.canonical[group][name];
    const bytes = await readRegularFile(target, path, {required: false});
    canonical.push(bytes === null ? {kind, path, exists: false, ignored: null, size: null, digest: null} : {
      kind,
      path,
      exists: true,
      ignored: await ignored(target, path),
      size: bytes.length,
      digest: digestRecord({bytes: bytes.toString('base64')}),
    });
  }
  const conditional = [];
  if (config.records.conditional.length > 0) {
    const files = await candidateFiles(target);
    for (const mapping of config.records.conditional) {
      for (const file of files.filter(({portable}) => selected(portable, [mapping.selector]))) {
        if (file.unsafe) throw new CraftProfileError('target.file-unsafe');
        const bytes = await readRegularFile(target, file.portable, {required: true});
        conditional.push({
          mappingId: mapping.id,
          path: file.portable,
          ignored: await ignored(target, file.portable),
          size: bytes.length,
          digest: digestRecord({bytes: bytes.toString('base64')}),
        });
      }
    }
  }
  conditional.sort((left, right) => compareStrings(`${left.mappingId}\u0000${left.path}`, `${right.mappingId}\u0000${right.path}`));
  return {canonical, conditional};
}

function parseComposer(bytes) {
  let value;
  try { value = JSON.parse(bytes.toString('utf8')); } catch { throw new CraftProfileError('target.composer-invalid'); }
  if (
    value === null || typeof value !== 'object' || Array.isArray(value) || value.type !== 'craft-plugin' ||
    typeof value.name !== 'string' || !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/u.test(value.name) ||
    value.extra === null || typeof value.extra !== 'object' || typeof value.extra.handle !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value.extra.handle)
  ) throw new CraftProfileError('target.composer-invalid');
  const scripts = value.scripts !== null && typeof value.scripts === 'object' && !Array.isArray(value.scripts) ? value.scripts : {};
  const requires = {
    ...(value.require !== null && typeof value.require === 'object' && !Array.isArray(value.require) ? value.require : {}),
    ...(value['require-dev'] !== null && typeof value['require-dev'] === 'object' && !Array.isArray(value['require-dev']) ? value['require-dev'] : {}),
  };
  return {name: value.name, handle: value.extra.handle, scripts, requires};
}

function scriptLines(value) {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value) && value.every((line) => typeof line === 'string')) return [...value];
  throw new CraftProfileError('target.composer-script-invalid');
}

function composerScriptCapability(scripts, scriptId) {
  if (!Object.hasOwn(scripts, scriptId)) return {declared: false, definitionDigest: null, composerAliasClosureDigest: null};
  const pending = [scriptId];
  const definitions = [];
  const seen = new Set();
  while (pending.length > 0) {
    const current = pending.pop();
    if (seen.has(current)) continue;
    seen.add(current);
    if (!Object.hasOwn(scripts, current)) continue;
    const lines = scriptLines(scripts[current]);
    definitions.push({id: current, digest: digestRecord({lines})});
    for (const line of lines) {
      for (const match of line.matchAll(/(?:^|\s)@([A-Za-z0-9_.:-]+)/gu)) pending.push(match[1]);
    }
  }
  definitions.sort((left, right) => compareStrings(left.id, right.id));
  return {
    declared: true,
    definitionDigest: definitions.find(({id}) => id === scriptId).digest,
    composerAliasClosureDigest: digestRecord({definitions}),
  };
}

async function candidateRecipeInputs(target, config, files) {
  const result = [];
  for (const recipe of config.checkRecipes) {
    for (const path of files.filter((path) => selected(path, recipe.candidateInputs))) {
      const bytes = await readRegularFile(target, path, {required: true});
      result.push({recipeId: recipe.id, path, digest: digestRecord({bytes: bytes.toString('base64')})});
    }
  }
  return result.sort((left, right) => compareStrings(`${left.recipeId}\u0000${left.path}`, `${right.recipeId}\u0000${right.path}`));
}

export async function inspectCraftPluginTarget({workspaceRoot, pluginTarget, adoptionConfig}) {
  try {
    const config = validateAdoptionConfig(adoptionConfig);
    const workspace = await canonicalDirectory(workspaceRoot, 'target.workspace-invalid');
    const targetPath = join(workspace, ...targetRelativePath(pluginTarget).split('/'));
    if (!isInside(workspace, targetPath)) throw new CraftProfileError('target.containment');
    const target = await canonicalDirectory(targetPath, 'target.directory-invalid');
    const {stdout: rootOutput} = await git(target, ['rev-parse', '--show-toplevel'], 'target.git-invalid');
    const repositoryRoot = await realpath(rootOutput.trim()).catch(() => null);
    if (repositoryRoot !== target) throw new CraftProfileError('target.not-independent');
    const gitMarker = await lstat(join(target, '.git')).catch(() => null);
    if (gitMarker === null || gitMarker.isSymbolicLink() || (!gitMarker.isDirectory() && !gitMarker.isFile())) throw new CraftProfileError('target.git-invalid');
    const composer = parseComposer(await readRegularFile(target, 'composer.json', {required: true}));
    const readme = await readRegularFile(target, 'README.md', {required: true});
    const preReleaseMarkerPresent = readme.toString('utf8').includes('## ⚠️ Pre-Release');
    const records = await recordInventory(target, config);
    const recordByKind = new Map(records.canonical.map((record) => [record.kind, record]));
    const classification = preReleaseMarkerPresent ? 'pre-release' : 'published';
    const applicable = classification === 'pre-release' ? recordByKind.get('audit-pre-release') : recordByKind.get('audit-post-release');
    const legacy = recordByKind.get('audit-legacy');
    const files = await listedGitFiles(target);
    const capture = await captureGitWorktreeTransition({repositoryPath: target, baselineRevision: 'HEAD'});
    const report = canonicalize({
      format: REPORT_FORMAT,
      version: VERSION,
      adoptionConfigId: config.id,
      adoptionConfigDigest: computeAdoptionConfigDigest(config),
      target: {composerPackage: composer.name, craftHandle: composer.handle},
      repository: {independent: true, initialSnapshot: capture.repositoryState.resultSnapshot},
      release: {
        classification,
        preReleaseMarkerPresent,
        applicableAuditRecord: applicable.path,
        legacyMigrationRequired: legacy.exists,
      },
      records,
      capabilities: {
        documentation: files.some((path) => selected(path, config.selectors.documentation)),
        localization: files.some((path) => selected(path, config.selectors.localizationResources)),
        publicMetadata: files.some((path) => selected(path, config.selectors.publicMetadata)),
        composerScripts: {
          ci: composerScriptCapability(composer.scripts, 'ci'),
          ciFull: composerScriptCapability(composer.scripts, 'ci:full'),
          qualityGate: composerScriptCapability(composer.scripts, 'quality-gate'),
          fixCs: composerScriptCapability(composer.scripts, 'fix-cs'),
        },
        candidateInputs: await candidateRecipeInputs(target, config, files),
      },
      sharedDependencies: config.sharedPackages.map((dependency) => ({
        id: dependency.id,
        composerPackage: dependency.composerPackage,
        declared: Object.hasOwn(composer.requires, dependency.composerPackage),
        relationship: dependency.relationship,
        editBoundary: dependency.editBoundary,
      })).sort((left, right) => compareStrings(left.id, right.id)),
    });
    return validateAdoptionReport(report);
  } catch (error) {
    throw asCraftProfileError(error);
  }
}

export async function verifyResultCandidateCommitments({workspaceRoot, pluginTarget, adoptionConfig, authorityPayload}) {
  const report = await inspectCraftPluginTarget({workspaceRoot, pluginTarget, adoptionConfig});
  return verifyRecipeCommitmentsAgainstReport({authorityPayload, adoptionConfig, report});
}
