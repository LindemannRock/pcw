/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';

import {EvidenceRunnerError} from './errors.mjs';

const TERM_GRACE_MILLISECONDS = 150;
const KILL_CONFIRM_MILLISECONDS = 2_000;
const POLL_MILLISECONDS = 10;

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function processGroupExists(processGroupId) {
  try {
    process.kill(-processGroupId, 0);
    return true;
  } catch (error) {
    if (error?.code === 'ESRCH') return false;
    if (error?.code === 'EPERM') return true;
    throw new EvidenceRunnerError('evidence.cleanup-failed');
  }
}

function signalProcessGroup(processGroupId, signal) {
  try {
    process.kill(-processGroupId, signal);
  } catch (error) {
    if (error?.code !== 'ESRCH') throw new EvidenceRunnerError('evidence.cleanup-failed');
  }
}

async function waitForGroupExit(processGroupId, maximumMilliseconds) {
  const attempts = Math.ceil(maximumMilliseconds / POLL_MILLISECONDS);
  for (let attempt = 0; attempt <= attempts; attempt += 1) {
    if (!processGroupExists(processGroupId)) return true;
    if (attempt < attempts) await wait(POLL_MILLISECONDS);
  }
  return false;
}

async function cleanupProcessGroup(processGroupId) {
  if (!Number.isSafeInteger(processGroupId) || processGroupId <= 1) return true;
  if (!processGroupExists(processGroupId)) return true;
  signalProcessGroup(processGroupId, 'SIGTERM');
  if (await waitForGroupExit(processGroupId, TERM_GRACE_MILLISECONDS)) return true;
  signalProcessGroup(processGroupId, 'SIGKILL');
  if (await waitForGroupExit(processGroupId, KILL_CONFIRM_MILLISECONDS)) return true;
  throw new EvidenceRunnerError('evidence.cleanup-failed');
}

function outputAccumulator(onChunk) {
  const hash = createHash('sha256');
  let byteCount = 0;
  return {
    add(chunk) {
      byteCount += chunk.length;
      hash.update(chunk);
      onChunk(chunk.length);
    },
    finish() {
      return {byteCount, digest: `sha256:${hash.digest('hex')}`};
    },
  };
}

export async function executeCheck(check, workingDirectory) {
  let requestedFailure = null;
  let cleanupPromise = null;
  let processGroupId = null;
  let combinedBytes = 0;
  let timeout = null;

  const startCleanup = () => {
    if (processGroupId !== null && cleanupPromise === null) {
      cleanupPromise = cleanupProcessGroup(processGroupId).then(
        () => true,
        () => false,
      );
    }
  };
  const requestFailure = (code) => {
    requestedFailure ??= code;
    startCleanup();
  };
  const trackOutput = (byteCount) => {
    combinedBytes += byteCount;
    if (combinedBytes > check.maxOutputBytes) {
      requestFailure('evidence.check-output-overflow');
    }
  };

  const interrupted = () => requestFailure('evidence.interrupted');
  process.on('SIGINT', interrupted);
  process.on('SIGTERM', interrupted);
  try {
    let child;
    try {
      child = spawn(check.executable.path, check.arguments, {
        cwd: workingDirectory,
        detached: true,
        env: {...check.environment},
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      processGroupId = Number.isSafeInteger(child.pid) ? child.pid : null;
      if (requestedFailure !== null) startCleanup();
    } catch {
      throw new EvidenceRunnerError('evidence.check-launch-failed');
    }

    const stdout = outputAccumulator(trackOutput);
    const stderr = outputAccumulator(trackOutput);
    child.stdout.on('data', (chunk) => stdout.add(chunk));
    child.stderr.on('data', (chunk) => stderr.add(chunk));
    child.stdout.once('error', () => requestFailure('evidence.check-io-failed'));
    child.stderr.once('error', () => requestFailure('evidence.check-io-failed'));
    child.stdin.once('error', () => {});
    child.stdin.end();

    timeout = setTimeout(
      () => requestFailure('evidence.check-timeout'),
      check.timeoutMilliseconds,
    );

    const closed = new Promise((resolve) => {
      child.once('close', () => resolve(true));
    });
    const outcome = await new Promise((resolve) => {
      child.once('error', () => resolve({launchFailed: true}));
      child.once('exit', (exitCode, signal) => resolve({exitCode, signal}));
    });

    clearTimeout(timeout);
    timeout = null;

    const cleanupConfirmed = cleanupPromise === null
      ? await cleanupProcessGroup(processGroupId)
      : await cleanupPromise;
    if (!cleanupConfirmed) throw new EvidenceRunnerError('evidence.cleanup-failed');
    const streamsClosed = await Promise.race([
      closed,
      wait(KILL_CONFIRM_MILLISECONDS).then(() => false),
    ]);
    if (!streamsClosed) throw new EvidenceRunnerError('evidence.cleanup-failed');

    if (requestedFailure !== null) throw new EvidenceRunnerError(requestedFailure);
    if (outcome.launchFailed === true) {
      throw new EvidenceRunnerError('evidence.check-launch-failed');
    }
    if (outcome.signal !== null) throw new EvidenceRunnerError('evidence.check-signaled');
    if (!Number.isSafeInteger(outcome.exitCode)) {
      throw new EvidenceRunnerError('evidence.check-launch-failed');
    }

    return {
      cleanupConfirmed: true,
      classification: outcome.exitCode === 0 ? 'pass' : 'fail',
      exitCode: outcome.exitCode,
      stderr: stderr.finish(),
      stdout: stdout.finish(),
    };
  } catch (error) {
    if (processGroupId !== null) {
      const cleanupConfirmed = cleanupPromise === null
        ? await cleanupProcessGroup(processGroupId)
        : await cleanupPromise;
      if (!cleanupConfirmed) throw new EvidenceRunnerError('evidence.cleanup-failed');
    }
    if (requestedFailure !== null) throw new EvidenceRunnerError(requestedFailure);
    if (error instanceof EvidenceRunnerError) throw error;
    throw new EvidenceRunnerError('evidence.cleanup-failed');
  } finally {
    if (timeout !== null) clearTimeout(timeout);
    process.removeListener('SIGINT', interrupted);
    process.removeListener('SIGTERM', interrupted);
  }
}

export const EXECUTION_CONSTANTS_FOR_TEST = Object.freeze({
  killConfirmMilliseconds: KILL_CONFIRM_MILLISECONDS,
  termGraceMilliseconds: TERM_GRACE_MILLISECONDS,
});
