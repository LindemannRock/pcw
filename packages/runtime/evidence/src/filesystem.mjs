/** @copyright Copyright (c) 2026 LindemannRock */
import {constants as fileConstants} from 'node:fs';
import {createHash} from 'node:crypto';
import {access, lstat, open, realpath} from 'node:fs/promises';
import {isAbsolute, join, relative, resolve, sep} from 'node:path';

import {PLAN_LIMITS} from './constants.mjs';
import {EvidenceRunnerError} from './errors.mjs';

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u;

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

function contained(root, target) {
  const fromRoot = relative(root, target);
  return fromRoot === '' || (!isAbsolute(fromRoot) && fromRoot !== '..' && !fromRoot.startsWith(`..${sep}`));
}

export async function resolveRepositoryRoot(repositoryPath) {
  if (
    typeof repositoryPath !== 'string' ||
    repositoryPath.length === 0 ||
    repositoryPath.length > PLAN_LIMITS.maxPathLength ||
    CONTROL_CHARACTERS.test(repositoryPath) ||
    !isAbsolute(repositoryPath)
  ) throw new EvidenceRunnerError('evidence.repository-invalid');

  const target = resolve(repositoryPath);
  try {
    const stats = await lstat(target);
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      throw new EvidenceRunnerError('evidence.repository-invalid');
    }
    const canonical = await realpath(target);
    if (canonical !== target) throw new EvidenceRunnerError('evidence.repository-invalid');
    const gitEntry = await lstat(join(target, '.git'));
    if (
      gitEntry.isSymbolicLink() ||
      (!gitEntry.isDirectory() && !gitEntry.isFile())
    ) throw new EvidenceRunnerError('evidence.repository-invalid');
    return canonical;
  } catch (error) {
    if (error instanceof EvidenceRunnerError) throw error;
    throw new EvidenceRunnerError('evidence.repository-invalid');
  }
}

export async function resolveWorkingDirectory(repositoryRoot, workingDirectory) {
  const components = workingDirectory === '.' ? [] : workingDirectory.split('/');
  let current = repositoryRoot;
  try {
    for (const component of components) {
      current = join(current, component);
      const stats = await lstat(current);
      if (stats.isSymbolicLink() || !stats.isDirectory()) {
        throw new EvidenceRunnerError('evidence.working-directory-invalid');
      }
    }
    if (!contained(repositoryRoot, current) || await realpath(current) !== current) {
      throw new EvidenceRunnerError('evidence.working-directory-invalid');
    }
    return current;
  } catch (error) {
    if (error instanceof EvidenceRunnerError) throw error;
    throw new EvidenceRunnerError('evidence.working-directory-invalid');
  }
}

async function readExecutableIdentity(executablePath) {
  const target = resolve(executablePath);
  if (target !== executablePath) throw new EvidenceRunnerError('evidence.executable-invalid');

  let handle;
  try {
    const beforePath = await lstat(target, {bigint: true});
    if (beforePath.isSymbolicLink() || !beforePath.isFile()) {
      throw new EvidenceRunnerError('evidence.executable-invalid');
    }
    if (beforePath.size > BigInt(PLAN_LIMITS.maxExecutableBytes)) {
      throw new EvidenceRunnerError('evidence.executable-invalid');
    }
    if (await realpath(target) !== target) {
      throw new EvidenceRunnerError('evidence.executable-invalid');
    }
    await access(target, fileConstants.X_OK);

    handle = await open(target, fileConstants.O_RDONLY | (fileConstants.O_NOFOLLOW ?? 0));
    const beforeHandle = await handle.stat({bigint: true});
    if (!beforeHandle.isFile() || metadataIdentity(beforeHandle) !== metadataIdentity(beforePath)) {
      throw new EvidenceRunnerError('evidence.executable-invalid');
    }

    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let position = 0;
    const size = Number(beforeHandle.size);
    while (position < size) {
      const {bytesRead} = await handle.read(buffer, 0, Math.min(buffer.length, size - position), position);
      if (bytesRead === 0) throw new EvidenceRunnerError('evidence.executable-invalid');
      hash.update(buffer.subarray(0, bytesRead));
      position += bytesRead;
    }
    if ((await handle.read(buffer, 0, 1, position)).bytesRead !== 0) {
      throw new EvidenceRunnerError('evidence.executable-invalid');
    }

    const afterHandle = await handle.stat({bigint: true});
    const afterPath = await lstat(target, {bigint: true});
    if (
      metadataIdentity(afterHandle) !== metadataIdentity(beforeHandle) ||
      metadataIdentity(afterPath) !== metadataIdentity(beforePath)
    ) throw new EvidenceRunnerError('evidence.executable-invalid');

    return {
      path: target,
      sha256: `sha256:${hash.digest('hex')}`,
    };
  } catch (error) {
    if (error instanceof EvidenceRunnerError) throw error;
    throw new EvidenceRunnerError('evidence.executable-invalid');
  } finally {
    await handle?.close().catch(() => {});
  }
}

/** Inspect one exact regular executable without PATH lookup or symlink traversal. */
export async function inspectExecutable(executablePath) {
  if (typeof executablePath !== 'string') {
    throw new EvidenceRunnerError('evidence.executable-invalid');
  }
  return readExecutableIdentity(executablePath);
}

export async function verifyExecutable(executable) {
  const inspected = await readExecutableIdentity(executable.path);
  if (inspected.sha256 !== executable.sha256) {
    throw new EvidenceRunnerError('evidence.executable-changed');
  }
  return inspected.sha256;
}
