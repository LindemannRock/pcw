/** @copyright Copyright (c) 2026 LindemannRock */
import {spawn} from 'node:child_process';
import {constants as fsConstants} from 'node:fs';
import {lstat, open, realpath} from 'node:fs/promises';
import {isAbsolute, resolve} from 'node:path';

import {stableStringify} from '@proof-carrying-workflows/kernel';

import {
  BASE64URL_PATTERN,
  DIGEST_PATTERN,
  HELPER_REQUEST_FORMAT,
  HELPER_RESPONSE_FORMAT,
  HELPER_TIMEOUT_MS,
  KEY_ID_PATTERN,
  MAX_HELPER_INPUT,
  MAX_HELPER_OUTPUT,
  SAFE_ID_PATTERN,
  VERSION,
} from './constants.mjs';
import {digestBytes} from './digests.mjs';
import {asMacosKeychainSignerError, MacosKeychainSignerError} from './errors.mjs';
import {requireExactRecord, requireValue} from './structure.mjs';

async function canonicalHelper(path, expectedDigest) {
  requireValue(
    typeof path === 'string' && isAbsolute(path) && resolve(path) === path &&
    typeof expectedDigest === 'string' && DIGEST_PATTERN.test(expectedDigest),
    'macos-keychain.helper-invalid',
  );
  const stats = await lstat(path).catch(() => null);
  requireValue(stats !== null && stats.isFile() && !stats.isSymbolicLink(), 'macos-keychain.helper-invalid');
  requireValue(await realpath(path).catch(() => null) === path, 'macos-keychain.helper-invalid');
  let handle;
  try {
    handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    const before = await handle.stat();
    const bytes = await handle.readFile();
    const after = await handle.stat();
    requireValue(
      before.isFile() && before.size === stats.size && after.size === before.size &&
      after.mtimeMs === before.mtimeMs && digestBytes(bytes) === expectedDigest,
      'macos-keychain.helper-invalid',
    );
  } finally {
    await handle?.close().catch(() => {});
  }
  return path;
}

async function defaultExecuteHelper({helperExecutable, inputBytes}) {
  return new Promise((resolveResult) => {
    const child = spawn(helperExecutable, [], {
      env: {LANG: 'C', LC_ALL: 'C'},
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const stdout = [];
    let stdoutSize = 0;
    let overflow = false;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveResult(result);
    };
    child.stdout.on('data', (chunk) => {
      stdoutSize += chunk.length;
      if (stdoutSize > MAX_HELPER_OUTPUT) {
        overflow = true;
        child.kill('SIGKILL');
      } else stdout.push(Buffer.from(chunk));
    });
    child.stderr.on('data', () => {});
    child.on('error', () => finish({code: 127, stdout: Buffer.alloc(0)}));
    child.on('close', (code) => finish({
      code: overflow || !Number.isSafeInteger(code) ? 127 : code,
      stdout: overflow ? Buffer.alloc(0) : Buffer.concat(stdout),
    }));
    child.stdin.on('error', () => {});
    child.stdin.end(inputBytes);
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({code: 127, stdout: Buffer.alloc(0)});
    }, HELPER_TIMEOUT_MS);
  });
}

function canonicalRequest(value) {
  requireExactRecord(value, [
    'version', 'format', 'operation', 'service', 'account', 'expectedKeyId', 'privateKey', 'message',
  ], 'macos-keychain.helper-request-invalid');
  requireValue(
    value.version === VERSION && value.format === HELPER_REQUEST_FORMAT &&
    ['create', 'import', 'inspect', 'sign', 'delete'].includes(value.operation) &&
    typeof value.service === 'string' && SAFE_ID_PATTERN.test(value.service) &&
    typeof value.account === 'string' && SAFE_ID_PATTERN.test(value.account) &&
    (value.expectedKeyId === null || (typeof value.expectedKeyId === 'string' && KEY_ID_PATTERN.test(value.expectedKeyId))) &&
    (value.privateKey === null || (typeof value.privateKey === 'string' && BASE64URL_PATTERN.test(value.privateKey))) &&
    (value.message === null || (typeof value.message === 'string' && BASE64URL_PATTERN.test(value.message))),
    'macos-keychain.helper-request-invalid',
  );
  if (value.operation === 'create') requireValue(value.expectedKeyId === null && value.privateKey === null && value.message === null);
  if (value.operation === 'import') requireValue(value.expectedKeyId !== null && value.privateKey !== null && value.message === null);
  if (value.operation === 'sign') requireValue(value.expectedKeyId !== null && value.privateKey === null && value.message !== null);
  if (['inspect', 'delete'].includes(value.operation)) requireValue(value.expectedKeyId !== null && value.privateKey === null && value.message === null);
  return value;
}

function canonicalResponse(value, expectedOperation) {
  requireExactRecord(value, [
    'version', 'format', 'outcome', 'keyId', 'publicKey', 'signature',
  ], 'macos-keychain.helper-response-invalid');
  const outcomes = {create: 'created', import: 'imported', inspect: 'inspected', sign: 'signed', delete: 'deleted'};
  requireValue(
    value.version === VERSION && value.format === HELPER_RESPONSE_FORMAT && value.outcome === outcomes[expectedOperation] &&
    typeof value.keyId === 'string' && KEY_ID_PATTERN.test(value.keyId) &&
    (value.publicKey === null || (typeof value.publicKey === 'string' && BASE64URL_PATTERN.test(value.publicKey))) &&
    (value.signature === null || (typeof value.signature === 'string' && BASE64URL_PATTERN.test(value.signature))),
    'macos-keychain.helper-response-invalid',
  );
  if (expectedOperation === 'delete') requireValue(value.publicKey === null && value.signature === null);
  else if (expectedOperation === 'sign') requireValue(value.publicKey !== null && value.signature !== null);
  else requireValue(value.publicKey !== null && value.signature === null);
  return value;
}

export async function invokeMacosKeychainHelper(options, operation, fields, capabilities = {}) {
  try {
    requireExactRecord(options, ['helperExecutable', 'expectedHelperDigest'], 'macos-keychain.helper-invalid');
    const helperExecutable = await canonicalHelper(options.helperExecutable, options.expectedHelperDigest);
    const request = canonicalRequest({
      version: VERSION,
      format: HELPER_REQUEST_FORMAT,
      operation,
      service: fields.service,
      account: fields.account,
      expectedKeyId: fields.expectedKeyId ?? null,
      privateKey: fields.privateKey ?? null,
      message: fields.message ?? null,
    });
    const inputBytes = Buffer.from(`${stableStringify(request)}\n`, 'utf8');
    requireValue(inputBytes.length <= MAX_HELPER_INPUT, 'macos-keychain.helper-request-invalid');
    const executeHelper = capabilities.executeHelper ?? defaultExecuteHelper;
    requireValue(typeof executeHelper === 'function', 'macos-keychain.helper-invalid');
    let result;
    try {
      result = await executeHelper({helperExecutable, inputBytes: Buffer.from(inputBytes)});
    } catch {
      throw new MacosKeychainSignerError('macos-keychain.helper-failed');
    }
    requireValue(
      result !== null && typeof result === 'object' && !Array.isArray(result) &&
      Number.isSafeInteger(result.code) && result.code >= 0 && result.stdout instanceof Uint8Array &&
      result.stdout.byteLength <= MAX_HELPER_OUTPUT,
      'macos-keychain.helper-failed',
    );
    requireValue(result.code === 0, 'macos-keychain.helper-failed');
    let parsed;
    try {
      parsed = JSON.parse(Buffer.from(result.stdout).toString('utf8'));
    } catch {
      throw new MacosKeychainSignerError('macos-keychain.helper-response-invalid');
    }
    return canonicalResponse(parsed, operation);
  } catch (error) {
    throw asMacosKeychainSignerError(error);
  }
}
