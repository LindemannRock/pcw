/** @copyright Copyright (c) 2026 LindemannRock */
import {constants as fsConstants} from 'node:fs';
import {chmod, link, lstat, mkdir, open, realpath, unlink} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {randomUUID} from 'node:crypto';

import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';

import {digestBytes, digestValue} from './digests.mjs';
import {asDockerError, DockerEngineAdapterError} from './errors.mjs';

const NOFOLLOW = fsConstants.O_NOFOLLOW;

async function safeDirectory(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path === '/' || resolve(path) !== path) throw new DockerEngineAdapterError('docker-engine.cache-path-invalid');
  let current = '/';
  for (const component of path.split('/').filter(Boolean)) {
    current = join(current, component);
    let stat;
    try { stat = await lstat(current); } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      try { await mkdir(current, {mode: 0o700}); } catch (mkdirError) { if (mkdirError?.code !== 'EEXIST') throw mkdirError; }
      stat = await lstat(current);
    }
    if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(current) !== current) throw new DockerEngineAdapterError('docker-engine.cache-path-invalid');
  }
}

async function readRegularNoFollow(path) {
  const handle = await open(path, fsConstants.O_RDONLY | NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new DockerEngineAdapterError('docker-engine.launcher-invalid');
    return await handle.readFile();
  } finally { await handle.close(); }
}

async function verifyOwnedMode(path, mode, code) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o777) !== mode ||
    (typeof process.getuid === 'function' && stat.uid !== process.getuid())) throw new DockerEngineAdapterError(code);
}

async function publishAtomic(path, contents, mode) {
  const temporary = `${path}.tmp-${randomUUID()}`;
  const handle = await open(temporary, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | NOFOLLOW, mode);
  try { await handle.writeFile(contents); await handle.sync(); } finally { await handle.close(); }
  await chmod(temporary, mode);
  try { await link(temporary, path); } catch (error) { if (error?.code !== 'EEXIST') throw error; } finally { await unlink(temporary).catch(() => {}); }
}

async function syncDirectory(path) {
  const handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_DIRECTORY | NOFOLLOW);
  try { await handle.sync(); } finally { await handle.close(); }
}

export async function acquireDockerLauncher({sourcePath, cacheDirectory}) {
  try {
    if (typeof sourcePath !== 'string' || !sourcePath.startsWith('/') || resolve(sourcePath) !== sourcePath) throw new DockerEngineAdapterError('docker-engine.launcher-invalid');
    const sourceStat = await lstat(sourcePath);
    if (!sourceStat.isFile() || sourceStat.isSymbolicLink() || await realpath(sourcePath) !== sourcePath) throw new DockerEngineAdapterError('docker-engine.launcher-invalid');
    await safeDirectory(cacheDirectory);
    const cacheStat = await lstat(cacheDirectory);
    if ((cacheStat.mode & 0o777) !== 0o700 || (typeof process.getuid === 'function' && cacheStat.uid !== process.getuid())) throw new DockerEngineAdapterError('docker-engine.cache-path-invalid');
    const source = await readRegularNoFollow(sourcePath);
    const contentDigest = digestBytes(source);
    const hex = contentDigest.slice('sha256:'.length);
    const cachedPath = join(cacheDirectory, `${hex}.launcher`);
    const manifestPath = join(cacheDirectory, `${hex}.manifest.json`);
    await publishAtomic(cachedPath, source, 0o500);
    await verifyOwnedMode(cachedPath, 0o500, 'docker-engine.cache-integrity-mismatch');
    const cached = await readRegularNoFollow(cachedPath);
    if (digestBytes(cached) !== contentDigest) throw new DockerEngineAdapterError('docker-engine.cache-integrity-mismatch');
    const manifest = canonicalize({
      version: '1', format: 'proof-carrying-workflows.docker-launcher-cache',
      contentDigest,
      integrity: {algorithm: 'sha256', preimageFormat: 'proof-carrying-workflows.docker-launcher-cache-content'},
    });
    manifest.integrity.digest = digestValue({version: manifest.version, format: manifest.format, contentDigest: manifest.contentDigest});
    const manifestBytes = `${stableStringify(manifest)}\n`;
    await publishAtomic(manifestPath, manifestBytes, 0o400);
    await verifyOwnedMode(manifestPath, 0o400, 'docker-engine.cache-integrity-mismatch');
    const existingBytes = (await readRegularNoFollow(manifestPath)).toString('utf8');
    if (existingBytes !== manifestBytes) throw new DockerEngineAdapterError('docker-engine.cache-integrity-mismatch');
    await syncDirectory(cacheDirectory);
    return canonicalize({path: cachedPath, contentDigest, manifestDigest: manifest.integrity.digest, retained: true});
  } catch (error) { throw asDockerError(error, 'docker-engine.acquisition-failed'); }
}

export async function verifyCachedDockerLauncher(launcher) {
  try {
    if (launcher === null || typeof launcher !== 'object' || Array.isArray(launcher) || Object.keys(launcher).sort().join(',') !== 'contentDigest,manifestDigest,path,retained' || !launcher.path?.startsWith('/') ||
      !/^sha256:[0-9a-f]{64}$/u.test(launcher.contentDigest) || !/^sha256:[0-9a-f]{64}$/u.test(launcher.manifestDigest) || launcher.retained !== true) {
      throw new DockerEngineAdapterError('docker-engine.cache-integrity-mismatch');
    }
    await verifyOwnedMode(launcher.path, 0o500, 'docker-engine.cache-integrity-mismatch');
    const bytes = await readRegularNoFollow(launcher.path);
    if (digestBytes(bytes) !== launcher.contentDigest) throw new DockerEngineAdapterError('docker-engine.cache-integrity-mismatch');
    const hex = launcher.contentDigest.slice('sha256:'.length);
    const manifestPath = join(resolve(launcher.path, '..'), `${hex}.manifest.json`);
    await verifyOwnedMode(manifestPath, 0o400, 'docker-engine.cache-integrity-mismatch');
    const manifestBytes = (await readRegularNoFollow(manifestPath)).toString('utf8');
    const manifest = JSON.parse(manifestBytes);
    if (Object.keys(manifest).sort().join(',') !== 'contentDigest,format,integrity,version' || Object.keys(manifest.integrity ?? {}).sort().join(',') !== 'algorithm,digest,preimageFormat' ||
      manifest.integrity.algorithm !== 'sha256' || manifest.integrity.preimageFormat !== 'proof-carrying-workflows.docker-launcher-cache-content' ||
      manifestBytes !== `${stableStringify(manifest)}\n` || manifest.contentDigest !== launcher.contentDigest || manifest.integrity?.digest !== launcher.manifestDigest ||
      digestValue({version: manifest.version, format: manifest.format, contentDigest: manifest.contentDigest}) !== launcher.manifestDigest) {
      throw new DockerEngineAdapterError('docker-engine.cache-integrity-mismatch');
    }
    return canonicalize(launcher);
  } catch (error) { throw asDockerError(error, 'docker-engine.cache-integrity-mismatch'); }
}
