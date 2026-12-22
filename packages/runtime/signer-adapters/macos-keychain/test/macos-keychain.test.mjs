/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {createPrivateKey, createPublicKey, generateKeyPairSync, sign} from 'node:crypto';
import {mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

import {keyIdFromPublicKey, publicKeyRecordFromKey} from '@proof-carrying-workflows/authenticated-provenance/keys';

import {MACOS_KEYCHAIN_CUSTODY_MODEL, buildMacosKeychainKeyReference} from '../src/index.mjs';
import {digestBytes} from '../src/digests.mjs';
import {
  createMacosKeychainKey,
  deleteMacosKeychainKey,
  importMacosKeychainKey,
  inspectMacosKeychainKey,
} from '../src/key-lifecycle.mjs';
import {createMacosKeychainSigner} from '../src/signing.mjs';

function response(outcome, key, signature = null) {
  const publicKey = createPublicKey(key);
  return Buffer.from(`${JSON.stringify({
    format: 'proof-carrying-workflows.macos-keychain-helper-response',
    keyId: keyIdFromPublicKey(publicKey),
    outcome,
    publicKey: publicKey.export({format: 'der', type: 'spki'}).toString('base64url'),
    signature: signature === null ? null : signature.toString('base64url'),
    version: '1',
  })}\n`);
}

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-keychain-adapter.')));
  const helperExecutable = join(root, 'helper');
  const helperBytes = Buffer.from('test-only-native-helper');
  await writeFile(helperExecutable, helperBytes, {mode: 0o700});
  const keys = new Map();
  const calls = [];
  const executeHelper = async ({helperExecutable: observedHelper, inputBytes}) => {
    assert.equal(observedHelper, helperExecutable);
    const request = JSON.parse(Buffer.from(inputBytes).toString('utf8'));
    calls.push(structuredClone(request));
    const identity = `${request.service}\0${request.account}`;
    if (request.operation === 'create') {
      if (keys.has(identity)) return {code: 2, stdout: Buffer.alloc(0)};
      const key = generateKeyPairSync('ed25519').privateKey;
      keys.set(identity, key);
      return {code: 0, stdout: response('created', key)};
    }
    if (request.operation === 'import') {
      if (keys.has(identity)) return {code: 2, stdout: Buffer.alloc(0)};
      const key = createPrivateKey({key: Buffer.from(request.privateKey, 'base64url'), format: 'der', type: 'pkcs8'});
      if (keyIdFromPublicKey(createPublicKey(key)) !== request.expectedKeyId) return {code: 2, stdout: Buffer.alloc(0)};
      keys.set(identity, key);
      return {code: 0, stdout: response('imported', key)};
    }
    const key = keys.get(identity);
    if (key === undefined || keyIdFromPublicKey(createPublicKey(key)) !== request.expectedKeyId) {
      return {code: 2, stdout: Buffer.alloc(0)};
    }
    if (request.operation === 'inspect') return {code: 0, stdout: response('inspected', key)};
    if (request.operation === 'sign') {
      return {code: 0, stdout: response('signed', key, sign(null, Buffer.from(request.message, 'base64url'), key))};
    }
    if (request.operation === 'delete') {
      keys.delete(identity);
      return {code: 0, stdout: Buffer.from(`${JSON.stringify({
        format: 'proof-carrying-workflows.macos-keychain-helper-response',
        keyId: request.expectedKeyId,
        outcome: 'deleted',
        publicKey: null,
        signature: null,
        version: '1',
      })}\n`)};
    }
    return {code: 2, stdout: Buffer.alloc(0)};
  };
  return {
    root,
    helperExecutable,
    expectedHelperDigest: digestBytes(helperBytes),
    executeHelper,
    keys,
    calls,
  };
}

async function withFixture(operation) {
  const value = await fixture();
  try {
    return await operation(value);
  } finally {
    value.keys.clear();
    await rm(value.root, {recursive: true, force: true});
  }
}

function common(value) {
  return {
    version: '1',
    helperExecutable: value.helperExecutable,
    expectedHelperDigest: value.expectedHelperDigest,
  };
}

test('pure key references state the exact exportable pilot custody model', () => {
  const key = generateKeyPairSync('ed25519').publicKey;
  const reference = buildMacosKeychainKeyReference({
    service: 'pcw.test',
    account: 'one',
    keyId: keyIdFromPublicKey(key),
    publicKey: publicKeyRecordFromKey(key),
  });
  assert.equal(reference.exportability, 'exportable');
  assert.equal(reference.storageProtection, 'keychain-encrypted-at-rest');
  assert.deepEqual(MACOS_KEYCHAIN_CUSTODY_MODEL, {
    custody: 'macos-keychain-generic-password',
    exportability: 'exportable',
    storageProtection: 'keychain-encrypted-at-rest',
    accessibility: 'when-unlocked-this-device-only',
    hardwareBacked: false,
    nonExportable: false,
  });
  assert.throws(() => buildMacosKeychainKeyReference({...reference, service: '/private/item'}));
});

test('create, inspect, sign, and exact delete compose without exposing private material', async () => withFixture(async (value) => {
  const reference = await createMacosKeychainKey({
    ...common(value), service: 'pcw.test.lifecycle', account: 'owned-key',
  }, {executeHelper: value.executeHelper});
  assert.deepEqual(await inspectMacosKeychainKey({
    ...common(value), reference,
  }, {executeHelper: value.executeHelper}), reference);
  const signer = createMacosKeychainSigner({...common(value), reference}, {executeHelper: value.executeHelper});
  const preimage = Buffer.from('domain-separated-suite-checkpoint-preimage');
  const signature = await signer(preimage, {algorithm: 'ed25519', keyId: reference.keyId});
  assert.equal(signature.length, 64);
  assert.deepEqual(await deleteMacosKeychainKey({
    ...common(value), reference,
  }, {executeHelper: value.executeHelper}), {deleted: true, keyId: reference.keyId});
  assert.equal(value.keys.size, 0);
  assert.equal(JSON.stringify(reference).includes('private'), false);
  assert.equal(JSON.stringify(signature).includes(value.root), false);
  assert.deepEqual(value.calls.map(({operation}) => operation), ['create', 'inspect', 'sign', 'delete']);
}));

test('import sends PKCS8 only through helper stdin and returns public material only', async () => withFixture(async (value) => {
  const privateKey = generateKeyPairSync('ed25519').privateKey;
  const reference = await importMacosKeychainKey({
    ...common(value), service: 'pcw.test.import', account: 'owned-key', privateKey,
  }, {executeHelper: value.executeHelper});
  assert.equal(reference.keyId, keyIdFromPublicKey(createPublicKey(privateKey)));
  assert.equal(typeof value.calls[0].privateKey, 'string');
  assert.equal(Object.hasOwn(reference, 'privateKey'), false);
  assert.equal((await readFile(value.helperExecutable)).toString(), 'test-only-native-helper');
}));

test('duplicates, key substitution, helper drift, and forged signatures fail closed without foreign deletion', async () => withFixture(async (value) => {
  const reference = await createMacosKeychainKey({
    ...common(value), service: 'pcw.test.adversarial', account: 'owned-key',
  }, {executeHelper: value.executeHelper});
  value.keys.set('foreign\0item', generateKeyPairSync('ed25519').privateKey);
  await assert.rejects(createMacosKeychainKey({
    ...common(value), service: reference.service, account: reference.account,
  }, {executeHelper: value.executeHelper}), {code: 'macos-keychain.helper-failed'});
  const foreign = generateKeyPairSync('ed25519').publicKey;
  await assert.rejects(inspectMacosKeychainKey({
    ...common(value),
    reference: {...reference, keyId: keyIdFromPublicKey(foreign), publicKey: publicKeyRecordFromKey(foreign)},
  }, {executeHelper: value.executeHelper}), {code: 'macos-keychain.helper-failed'});
  await assert.rejects(inspectMacosKeychainKey({
    ...common(value), expectedHelperDigest: `sha256:${'0'.repeat(64)}`, reference,
  }, {executeHelper: value.executeHelper}), {code: 'macos-keychain.helper-invalid'});
  const badSigner = createMacosKeychainSigner({...common(value), reference}, {
    executeHelper: async ({inputBytes}) => {
      const request = JSON.parse(Buffer.from(inputBytes).toString('utf8'));
      const key = value.keys.get(`${request.service}\0${request.account}`);
      return {code: 0, stdout: response('signed', key, Buffer.alloc(64))};
    },
  });
  await assert.rejects(badSigner(Buffer.from('message'), {algorithm: 'ed25519', keyId: reference.keyId}), {
    code: 'macos-keychain.signature-invalid',
  });
  await deleteMacosKeychainKey({...common(value), reference}, {executeHelper: value.executeHelper});
  assert.equal(value.keys.has('foreign\0item'), true);
}));

test('concurrent same-identity key substitution is not deleted', async () => withFixture(async (value) => {
  const reference = await createMacosKeychainKey({
    ...common(value), service: 'pcw.test.delete-race', account: 'owned-key',
  }, {executeHelper: value.executeHelper});
  const identity = `${reference.service}\0${reference.account}`;
  const replacement = generateKeyPairSync('ed25519').privateKey;
  value.keys.set(identity, replacement);
  await assert.rejects(deleteMacosKeychainKey({
    ...common(value), reference,
  }, {executeHelper: value.executeHelper}), {code: 'macos-keychain.helper-failed'});
  assert.equal(value.keys.get(identity), replacement);
}));

test('native helper uses Security.framework and CryptoKit without secret argv or filesystem material', async () => {
  const source = await readFile(new URL('../native/pcw-macos-keychain-helper.swift', import.meta.url), 'utf8');
  for (const required of [
    'import CryptoKit',
    'import Security',
    'SecItemAdd',
    'SecItemCopyMatching',
    'SecItemDelete',
    'kSecAttrGeneric as String] = Data(expectedKeyId.utf8)',
    'SecItemDelete(itemQuery(service: service, account: account, expectedKeyId: expectedKeyId)',
    'SecItemCopyMatching(itemQuery(service: service, account: account, expectedKeyId: expectedKeyId)',
    'kSecAttrAccessibleWhenUnlockedThisDeviceOnly',
    'FileHandle.standardInput.readDataToEndOfFile()',
  ]) assert.ok(source.includes(required), required);
  for (const forbidden of ['CommandLine.arguments', 'ProcessInfo.processInfo.environment', 'FileManager.default.createFile']) {
    assert.equal(source.includes(forbidden), false, forbidden);
  }
  assert.equal(source.includes('SecItemDelete(itemQuery(service: service, account: account) as CFDictionary)'), false);
});

test('pure entries cannot import filesystem, child-process, native helper, or capability modules', async () => {
  const root = new URL('../src/', import.meta.url);
  const source = `${await readFile(new URL('index.mjs', root), 'utf8')}\n${await readFile(new URL('contracts.mjs', root), 'utf8')}`;
  for (const forbidden of ['node:fs', 'node:child_process', './helper.mjs', './key-lifecycle.mjs', './signing.mjs']) {
    assert.equal(source.includes(forbidden), false, forbidden);
  }
});
