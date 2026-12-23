/** @copyright Copyright (c) 2026 LindemannRock */
import {execFileSync, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstat, mkdir, open, readFile, realpath, rename, rmdir, unlink, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

import {stableStringify} from '@proof-carrying-workflows/kernel';
import {computeProfileDigest, validateProfile} from '@proof-carrying-workflows/orchestrator/contracts';

import {
  computeDistributionContentDigest,
  digestBytes,
  DISTRIBUTION_CONTENT_SERIALIZATION,
  DISTRIBUTION_FORMAT,
  DISTRIBUTION_MANIFEST_PATH,
  DISTRIBUTION_VERSION,
} from './distribution.mjs';

export const INSTALLATION_FORMAT = 'proof-carrying-workflows.installation';
export const INSTALLATION_VERSION = '2';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_NAME = '@lindemannrock/pcw';
const OLD_NAME = '@proof-carrying-workflows/cli';
const DIGEST = /^sha256:[0-9a-f]{64}$/u;
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

export class InstallationError extends Error {
  constructor(code) {
    super(code);
    this.name = 'InstallationError';
    this.code = code;
    this.exitCode = 2;
  }
}

function fail(code) {
  throw new InstallationError(code);
}

function exact(value, keys, code) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(code);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) fail(code);
}

function portablePath(value, code) {
  if (typeof value !== 'string' || value === '' || value.startsWith('/') || value.startsWith('\\') || /^[A-Za-z]:/u.test(value) || value.includes('\\')) fail(code);
  if (value.split('/').some((part) => part === '' || part === '.' || part === '..')) fail(code);
  return value;
}

function portableRequest(value, version) {
  if (value === version && EXACT_VERSION.test(value)) return value;
  if (typeof value !== 'string' || !value.startsWith('file:')) fail('installation.package-request');
  portablePath(value.slice(5), 'installation.package-request');
  return value;
}

function integrityBytes(value) {
  if (typeof value !== 'string' || value.length !== 95 || !value.startsWith('sha512-')) return null;
  const bytes = Buffer.from(value.slice(7), 'base64');
  return bytes.length === 64 && `sha512-${bytes.toString('base64')}` === value ? bytes : null;
}

async function verifyLockedArchive(project, locked, manifestBytes) {
  const digest = integrityBytes(locked.integrity);
  if (!digest) fail('installation.lockfile-package');
  let path;
  if (locked.resolved.startsWith('file:')) {
    const relative = portablePath(locked.resolved.slice(5), 'installation.archive-path');
    path = join(project, relative);
    if (await realpath(path).catch(() => null) !== path) fail('installation.archive-unavailable');
  } else {
    // npm's content-addressed cache keeps the original compressed tarball bytes.
    let cache;
    try {
      cache = execFileSync('npm', ['config', 'get', 'cache'], {cwd: project, encoding: 'utf8', timeout: 10_000}).trim();
    } catch { fail('installation.archive-unavailable'); }
    const hex = digest.toString('hex');
    path = join(cache, '_cacache', 'content-v2', 'sha512', hex.slice(0, 2), hex.slice(2, 4), hex.slice(4));
  }
  const archive = await readRegular(path, 'installation.archive-unavailable');
  if (!createHash('sha512').update(archive).digest().equals(digest)) fail('installation.archive-integrity');
  // Feed the verified buffer to tar so replacing the pathname cannot change the input.
  const member = `package/${DISTRIBUTION_MANIFEST_PATH}`;
  const options = {input: archive, timeout: 10_000, maxBuffer: 4 * 1024 * 1024};
  const listing = spawnSync('tar', ['-tzf', '-', member], options);
  if (listing.status !== 0 || listing.stdout.toString() !== `${member}\n`) fail('installation.archive-manifest');
  const extracted = spawnSync('tar', ['-xzOf', '-', member], options);
  if (extracted.status !== 0 || !manifestBytes.equals(extracted.stdout)) fail('installation.archive-manifest');
}

async function readRegular(path, code) {
  const stats = await lstat(path).catch(() => null);
  if (stats === null || !stats.isFile() || stats.isSymbolicLink()) fail(code);
  return readFile(path);
}

async function readJson(path, code) {
  try {
    return JSON.parse((await readRegular(path, code)).toString('utf8'));
  } catch (error) {
    if (error instanceof InstallationError) throw error;
    fail(code);
  }
}

function validateDistributionManifest(value) {
  exact(value, ['format', 'version', 'package', 'content', 'catalog', 'profiles'], 'installation.distribution-manifest');
  if (value.format !== DISTRIBUTION_FORMAT || value.version !== DISTRIBUTION_VERSION) fail('installation.distribution-version');
  exact(value.package, ['name', 'version'], 'installation.distribution-package');
  if (value.package.name !== PACKAGE_NAME || !EXACT_VERSION.test(value.package.version)) fail('installation.distribution-package');
  exact(value.content, ['algorithm', 'serialization', 'digest'], 'installation.distribution-content');
  if (value.content.algorithm !== 'sha256' || value.content.serialization !== DISTRIBUTION_CONTENT_SERIALIZATION || !DIGEST.test(value.content.digest)) fail('installation.distribution-content');
  exact(value.catalog, ['path', 'digest'], 'installation.distribution-catalog');
  portablePath(value.catalog.path, 'installation.distribution-catalog');
  if (!DIGEST.test(value.catalog.digest)) fail('installation.distribution-catalog');
  if (!Array.isArray(value.profiles) || value.profiles.length === 0) fail('installation.distribution-profiles');
  const ids = new Set();
  for (const profile of value.profiles) {
    exact(profile, ['id', 'path', 'digest'], 'installation.distribution-profile');
    if (typeof profile.id !== 'string' || !ID.test(profile.id) || ids.has(profile.id)) fail('installation.distribution-profile');
    ids.add(profile.id);
    portablePath(profile.path, 'installation.distribution-profile');
    if (!DIGEST.test(profile.digest)) fail('installation.distribution-profile');
  }
  return value;
}

export function validateInstallationRecord(value) {
  exact(value, ['format', 'version', 'installer', 'package', 'catalog', 'profile'], 'installation.record');
  if (value.format !== INSTALLATION_FORMAT || value.version !== INSTALLATION_VERSION) fail('installation.version');
  exact(value.installer, ['id', 'version', 'lockfile'], 'installation.installer');
  if (value.installer.id !== 'npm-package-lock' || value.installer.version !== '1' || value.installer.lockfile !== 'package-lock.json') fail('installation.installer');
  exact(value.package, ['name', 'version', 'request', 'integrity', 'distributionManifestDigest', 'contentDigest'], 'installation.package');
  if (value.package.name !== PACKAGE_NAME || !EXACT_VERSION.test(value.package.version)) fail('installation.package');
  portableRequest(value.package.request, value.package.version);
  if (!integrityBytes(value.package.integrity) || !DIGEST.test(value.package.distributionManifestDigest) || !DIGEST.test(value.package.contentDigest)) fail('installation.package');
  exact(value.catalog, ['pathBase', 'path', 'digest'], 'installation.catalog');
  if (value.catalog.pathBase !== 'package-root') fail('installation.catalog');
  portablePath(value.catalog.path, 'installation.catalog');
  if (!DIGEST.test(value.catalog.digest)) fail('installation.catalog');
  exact(value.profile, ['id', 'pathBase', 'path', 'digest'], 'installation.profile');
  if (typeof value.profile.id !== 'string' || !ID.test(value.profile.id) || value.profile.pathBase !== 'suite-root') fail('installation.profile');
  portablePath(value.profile.path, 'installation.profile');
  if (!DIGEST.test(value.profile.digest)) fail('installation.profile');
  return value;
}

async function inspectProject(projectPath, profileId = null) {
  const project = await realpath(resolve(projectPath)).catch(() => fail('installation.project'));
  const projectStats = await lstat(project);
  if (!projectStats.isDirectory() || projectStats.isSymbolicLink()) fail('installation.project');
  let installedRoot = project;
  for (const segment of ['node_modules', ...PACKAGE_NAME.split('/')]) {
    installedRoot = join(installedRoot, segment);
    const stats = await lstat(installedRoot).catch(() => fail('installation.package-missing'));
    if (stats.isSymbolicLink() || !stats.isDirectory()) fail('installation.package-not-local');
  }
  if (await realpath(installedRoot) !== installedRoot || installedRoot !== await realpath(packageRoot)) fail('installation.package-not-local');

  const manifestBytes = await readRegular(join(packageRoot, ...DISTRIBUTION_MANIFEST_PATH.split('/')), 'installation.distribution-manifest');
  let distribution;
  try { distribution = validateDistributionManifest(JSON.parse(manifestBytes.toString('utf8'))); } catch (error) {
    if (error instanceof InstallationError) throw error;
    fail('installation.distribution-manifest');
  }
  const installedManifest = await readJson(join(packageRoot, 'package.json'), 'installation.package-manifest');
  if (installedManifest.name !== distribution.package.name || installedManifest.version !== distribution.package.version) fail('installation.package-version');
  try {
    if (await computeDistributionContentDigest(packageRoot) !== distribution.content.digest) fail('installation.content-mismatch');
  } catch (error) {
    if (error.message === 'distribution.bin-entry') fail('installation.bin-entry');
    throw error;
  }

  const catalogBytes = await readRegular(join(packageRoot, ...distribution.catalog.path.split('/')), 'installation.catalog-missing');
  if (digestBytes(catalogBytes) !== distribution.catalog.digest) fail('installation.catalog-mismatch');

  const projectManifest = await readJson(join(project, 'package.json'), 'installation.project-manifest');
  const declaresLegacy = manifest => ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
    .some(key => Object.hasOwn(manifest?.[key] ?? {}, OLD_NAME));
  const legacyPath = 'node_modules/' + OLD_NAME;
  const legacy = await lstat(join(project, legacyPath)).catch(error => {
    if (error.code !== 'ENOENT') fail('installation.package-conflict');
    return null;
  });
  if (legacy || declaresLegacy(projectManifest)) fail('installation.package-conflict');
  const sections = ['dependencies', 'devDependencies'].filter((section) => Object.hasOwn(projectManifest[section] ?? {}, PACKAGE_NAME));
  if (sections.length !== 1) fail('installation.package-request');
  const request = portableRequest(projectManifest[sections[0]][PACKAGE_NAME], distribution.package.version);

  const lock = await readJson(join(project, 'package-lock.json'), 'installation.lockfile');
  if (lock.lockfileVersion !== 3 || lock.packages === null || typeof lock.packages !== 'object') fail('installation.lockfile');
  if (declaresLegacy(lock.packages['']) || Object.hasOwn(lock.packages, legacyPath)) fail('installation.package-conflict');
  if ((lock.packages['']?.[sections[0]]?.[PACKAGE_NAME]) !== request) fail('installation.lockfile-request');
  const locked = lock.packages[`node_modules/${PACKAGE_NAME}`];
  const resolved = locked?.resolved;
  const resolutionMatches = request.startsWith('file:')
    ? resolved === request
    : typeof resolved === 'string' && resolved.length > 0;
  if (locked === null || typeof locked !== 'object' || locked.version !== distribution.package.version || !resolutionMatches) fail('installation.lockfile-package');

  await verifyLockedArchive(project, locked, manifestBytes);

  const selectedId = profileId ?? null;
  const selected = selectedId === null ? null : distribution.profiles.find(({id}) => id === selectedId);
  if (selectedId !== null && selected === undefined) fail('installation.profile-unknown');
  let profile = null;
  if (selected !== null) {
    profile = validateProfile(await readJson(join(packageRoot, ...selected.path.split('/')), 'installation.profile-source'));
    if (profile.id !== selected.id || computeProfileDigest(profile) !== selected.digest) fail('installation.profile-source-mismatch');
  }

  return {
    project,
    distribution,
    distributionManifestDigest: digestBytes(manifestBytes),
    request,
    integrity: locked.integrity,
    profile,
  };
}

function installationRecord(inspection, profile) {
  const selected = inspection.distribution.profiles.find(({id}) => id === profile.id);
  return {
    catalog: {
      digest: inspection.distribution.catalog.digest,
      path: inspection.distribution.catalog.path,
      pathBase: 'package-root',
    },
    format: INSTALLATION_FORMAT,
    installer: {id: 'npm-package-lock', lockfile: 'package-lock.json', version: '1'},
    package: {
      contentDigest: inspection.distribution.content.digest,
      distributionManifestDigest: inspection.distributionManifestDigest,
      integrity: inspection.integrity,
      name: PACKAGE_NAME,
      request: inspection.request,
      version: inspection.distribution.package.version,
    },
    profile: {digest: selected.digest, id: selected.id, path: '.pcw/profile.json', pathBase: 'suite-root'},
    version: INSTALLATION_VERSION,
  };
}

function installationDigest(record) {
  return digestBytes(Buffer.from(stableStringify(record), 'utf8'));
}

function summary(record) {
  return {
    catalogDigest: record.catalog.digest,
    contentDigest: record.package.contentDigest,
    installationDigest: installationDigest(record),
    packageIntegrity: record.package.integrity,
    packageName: record.package.name,
    packageVersion: record.package.version,
    profileDigest: record.profile.digest,
    profileId: record.profile.id,
    status: 'valid',
  };
}

async function existingState(project) {
  const directory = join(project, '.pcw');
  const directoryStats = await lstat(directory).catch(() => null);
  if (directoryStats !== null && (!directoryStats.isDirectory() || directoryStats.isSymbolicLink())) fail('installation.directory');
  const installationPath = join(directory, 'installation.json');
  const profilePath = join(directory, 'profile.json');
  const installationStats = await lstat(installationPath).catch(() => null);
  const profileStats = await lstat(profilePath).catch(() => null);
  if ((installationStats === null) !== (profileStats === null)) fail('installation.partial');
  return {directory, directoryStats, installationPath, profilePath, present: installationStats !== null};
}

// Local preflight only: no installation or approval is inferred from package presence.
export async function inspectSetup(projectPath) {
  const project = await realpath(resolve(projectPath)).catch(() => fail('installation.project'));
  const state = await existingState(project);
  if (state.present) return validateInstallation({projectPath: project});
  const {distribution} = await inspectProject(project, 'generic-repository');
  return {status: 'not-initialized', packageVersion: distribution.package.version};
}

export async function initializeInstallation({projectPath, profileId}) {
  if (typeof projectPath !== 'string' || typeof profileId !== 'string' || !ID.test(profileId)) fail('installation.invocation');
  const inspection = await inspectProject(projectPath, profileId);
  const record = validateInstallationRecord(installationRecord(inspection, inspection.profile));
  const state = await existingState(inspection.project);
  if (state.present) {
    const result = await validateInstallation({projectPath: inspection.project});
    if (result.profileId !== profileId || result.installationDigest !== summary(record).installationDigest) fail('installation.existing-mismatch');
    return result;
  }

  let createdDirectory = false;
  let createdProfile = false;
  try {
    if (state.directoryStats === null) {
      await mkdir(state.directory, {mode: 0o755});
      createdDirectory = true;
    }
    await writeFile(state.profilePath, stableStringify(inspection.profile), {flag: 'wx', mode: 0o644});
    createdProfile = true;
    await writeFile(state.installationPath, stableStringify(record), {flag: 'wx', mode: 0o644});
  } catch (error) {
    if (createdProfile) await unlink(state.profilePath).catch(() => {});
    if (createdDirectory) await rmdir(state.directory).catch(() => {});
    if (error instanceof InstallationError) throw error;
    fail('installation.write-failed');
  }
  return summary(record);
}

export async function validateInstallation({projectPath}) {
  if (typeof projectPath !== 'string') fail('installation.invocation');
  const project = await realpath(resolve(projectPath)).catch(() => fail('installation.project'));
  const state = await existingState(project);
  if (!state.present) fail('installation.missing');
  const record = validateInstallationRecord(await readJson(state.installationPath, 'installation.record-file'));
  const inspection = await inspectProject(project, record.profile.id);
  const expected = validateInstallationRecord(installationRecord(inspection, inspection.profile));
  if (stableStringify(record) !== stableStringify(expected)) fail('installation.identity-mismatch');
  const profile = validateProfile(await readJson(state.profilePath, 'installation.profile-file'));
  if (profile.id !== record.profile.id || computeProfileDigest(profile) !== record.profile.digest || stableStringify(profile) !== stableStringify(inspection.profile)) fail('installation.profile-mismatch');
  return summary(record);
}

export async function updateInstallation({projectPath, expectedInstallationDigest}) {
  if (typeof projectPath !== 'string' || typeof expectedInstallationDigest !== 'string' || !DIGEST.test(expectedInstallationDigest)) fail('installation.invocation');
  const project = await realpath(resolve(projectPath)).catch(() => fail('installation.project'));
  const state = await existingState(project);
  if (!state.present) fail('installation.missing');
  const lock = join(state.directory, '.installation-update.lock');
  try {
    await mkdir(lock, {mode: 0o700});
  } catch (error) {
    fail(error.code === 'EEXIST' ? 'installation.update-busy' : 'installation.update-failed');
  }
  try {
    return await replaceInstallation(project, state, expectedInstallationDigest);
  } finally {
    await rmdir(lock);
  }
}

// Only the published v0.20.0 archive is a supported predecessor. Its relative
// archive location varies by adopter. Never accept this identity for init/validate.
function priorRecord(record) {
  if (record?.package?.name !== OLD_NAME) return validateInstallationRecord(record);
  const request = record.package.request;
  if (typeof request !== 'string' || !request.startsWith('file:')) fail('installation.package');
  portableRequest(request, '0.20.0');
  const expected = {
    format: INSTALLATION_FORMAT,
    version: INSTALLATION_VERSION,
    installer: {id: 'npm-package-lock', lockfile: 'package-lock.json', version: '1'},
    package: {
      name: OLD_NAME, version: '0.20.0', request,
      integrity: 'sha512-LpxOhVifDs5lHmJ4wOCFBNXwe9Z3No/IN27JiXEDrtwrHZYr40H3bIsVls9fe03OEanriIuapkfCU015NRxb0Q==',
      distributionManifestDigest: 'sha256:e3389e9a0e6ccf3450e695aff9ce77d3bbd74517576c5ea5d1f87ef103fc1972',
      contentDigest: 'sha256:f03d15a70c0399947f0d8aad26defb0b2507cfdf8ba66f5104db4c252d32191b',
    },
    catalog: {pathBase: 'package-root', path: 'specifications/catalog.json',
      digest: 'sha256:d837ff630399573219569ea833f77d0390c721d627e4a99e524fb86a4539435a'},
    profile: {id: 'generic-repository', pathBase: 'suite-root', path: '.pcw/profile.json',
      digest: 'sha256:fc73007bd03ff9088af4df481b57327e0881d0f38ab2a2dfb50d3b5fc13af533'},
  };
  if (stableStringify(record) !== stableStringify(expected)) fail('installation.package');
  return record;
}

async function replaceInstallation(project, state, expectedInstallationDigest) {
  const previous = priorRecord(await readJson(state.installationPath, 'installation.record-file'));
  if (installationDigest(previous) !== expectedInstallationDigest) fail('installation.expected-mismatch');
  const previousProfile = validateProfile(await readJson(state.profilePath, 'installation.profile-file'));
  if (previousProfile.id !== previous.profile.id || computeProfileDigest(previousProfile) !== previous.profile.digest) fail('installation.profile-mismatch');

  const inspection = await inspectProject(project, previous.profile.id);
  if (computeProfileDigest(inspection.profile) !== previous.profile.digest || stableStringify(inspection.profile) !== stableStringify(previousProfile)) {
    fail('installation.profile-migration-required');
  }
  const next = validateInstallationRecord(installationRecord(inspection, inspection.profile));
  if (installationDigest(next) === expectedInstallationDigest) return summary(next);

  const temporary = join(state.directory, `.installation.${process.pid}.tmp`);
  let owned = false;
  try {
    const file = await open(temporary, 'wx', 0o644);
    owned = true;
    try { await file.writeFile(stableStringify(next)); } finally { await file.close(); }
    const current = priorRecord(await readJson(state.installationPath, 'installation.record-file'));
    if (installationDigest(current) !== expectedInstallationDigest) fail('installation.concurrent-change');
    await rename(temporary, state.installationPath);
  } catch (error) {
    if (owned) await unlink(temporary);
    if (error instanceof InstallationError) throw error;
    fail('installation.update-failed');
  }
  return {...summary(next), previousInstallationDigest: expectedInstallationDigest};
}
