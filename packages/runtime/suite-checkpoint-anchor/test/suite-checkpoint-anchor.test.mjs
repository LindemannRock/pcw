/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {generateKeyPairSync, sign} from 'node:crypto';
import {mkdtemp, readFile, readdir, realpath, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';
import {
  computeCheckpointDigest,
  createStoreManifest,
} from '@proof-carrying-workflows/suite-store/contracts';
import {buildSuiteCheckpoint} from '@proof-carrying-workflows/suite-store/evaluation';
import {createStoredSuiteCheckpoint} from '@proof-carrying-workflows/suite-store/inspection';
import {initializeSuiteStore} from '@proof-carrying-workflows/suite-store/store';
import {
  keyIdFromPublicKey,
  publicKeyRecordFromKey,
} from '@proof-carrying-workflows/authenticated-provenance/keys';

import {
  buildSuiteCheckpointAnchorSubject,
  canonicalSuiteCheckpointTrustPolicy,
  computeSuiteCheckpointTrustPolicyDigest,
  verifySuiteCheckpointAnchor,
} from '../src/index.mjs';
import {createSuiteCheckpointAnchor} from '../src/signing.mjs';
import {createSuiteCheckpointAnchorWithSigner} from '../src/external-signing.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(HERE, '..');
const STORE_ID = 'craft-plugin-suite';
const A = `sha256:${'a'.repeat(64)}`;
const B = `sha256:${'b'.repeat(64)}`;
const C = `sha256:${'c'.repeat(64)}`;

function checkpoint(eventCount = 0) {
  const hasEvent = eventCount > 0;
  return buildSuiteCheckpoint({
    manifest: createStoreManifest(STORE_ID),
    eventCount,
    ledgerHeadDigest: hasEvent ? (eventCount === 1 ? A : B) : null,
    targetHeads: new Map(hasEvent ? [[
      'consumer',
      {targetId: 'consumer', snapshot: `git-tree:sha1:${'1'.repeat(40)}`, transitionDigest: C},
    ]] : []),
    claimHeads: new Map(hasEvent ? [[
      'consumer\u0000documentation\u0000docs-current',
      {targetId: 'consumer', workflowId: 'documentation', claimId: 'docs-current', claimDigest: B},
    ]] : []),
    runHeads: new Map(hasEvent ? [[
      'consumer\u0000docs-run',
      {targetId: 'consumer', runId: 'docs-run', runDigest: A},
    ]] : []),
  });
}

function policyKey(publicKey, status = 'active') {
  return {
    keyId: keyIdFromPublicKey(publicKey),
    algorithm: 'ed25519',
    publicKey: publicKeyRecordFromKey(publicKey),
    roles: ['suite-store-checkpoint-anchor'],
    status,
  };
}

function policy(keys, {id = 'suite-anchor-policy', generation = 1} = {}) {
  return {
    version: '1',
    format: 'proof-carrying-workflows.suite-checkpoint-anchor-trust-policy',
    id,
    generation,
    keys,
  };
}

function fixture() {
  const first = generateKeyPairSync('ed25519');
  const second = generateKeyPairSync('ed25519');
  const currentCheckpoint = checkpoint(1);
  const trustPolicy = policy([policyKey(first.publicKey)]);
  const expectedTrustPolicyDigest = computeSuiteCheckpointTrustPolicyDigest(trustPolicy);
  const request = {
    version: '1',
    storeId: STORE_ID,
    checkpoint: currentCheckpoint.checkpoint,
    expectedCheckpointDigest: currentCheckpoint.digest,
    trustPolicy,
    expectedTrustPolicyDigest,
    privateKey: first.privateKey,
  };
  const anchor = createSuiteCheckpointAnchor(request);
  const options = {
    storeId: STORE_ID,
    checkpoint: currentCheckpoint.checkpoint,
    expectedCheckpointDigest: currentCheckpoint.digest,
    trustPolicy,
    expectedTrustPolicyDigest,
    policyContext: 'external-selection',
  };
  return {first, second, currentCheckpoint, trustPolicy, expectedTrustPolicyDigest, request, anchor, options};
}

function clone(value) {
  return structuredClone(value);
}

function externalRequest(value, signer = async (preimage) => sign(null, preimage, value.first.privateKey)) {
  const {privateKey: ignored, ...request} = value.request;
  return {
    ...request,
    expectedSignerKeyId: keyIdFromPublicKey(value.first.publicKey),
    signer,
  };
}

test('external signer receives only a copied preimage and frozen public metadata while preserving v1 wire format', async () => {
  const value = fixture();
  let receivedMetadata;
  const request = externalRequest(value, async (preimage, metadata) => {
    receivedMetadata = metadata;
    const signature = sign(null, Buffer.from(preimage), value.first.privateKey);
    preimage.fill(0);
    assert.equal(Object.isFrozen(metadata), true);
    assert.equal(Object.isFrozen(metadata.trustPolicy), true);
    assert.equal('checkpoint' in metadata, false);
    assert.equal('privateKey' in metadata, false);
    return signature;
  });
  const anchor = await createSuiteCheckpointAnchorWithSigner(request);
  assert.deepEqual(anchor, value.anchor);
  assert.equal(receivedMetadata.keyId, keyIdFromPublicKey(value.first.publicKey));
  assert.doesNotThrow(() => verifySuiteCheckpointAnchor(anchor, value.options));
});

test('external signer rejects malformed, substituted, and unauthorized signatures', async () => {
  const value = fixture();
  await assert.rejects(
    createSuiteCheckpointAnchorWithSigner(externalRequest(value, async () => new Uint8Array(63))),
    {code: 'suite-checkpoint-anchor.signature-invalid'},
  );
  await assert.rejects(
    createSuiteCheckpointAnchorWithSigner(externalRequest(value, async (preimage) => sign(null, preimage, value.second.privateKey))),
    {code: 'suite-checkpoint-anchor.signature-invalid'},
  );
  const request = externalRequest(value);
  request.expectedSignerKeyId = keyIdFromPublicKey(value.second.publicKey);
  await assert.rejects(createSuiteCheckpointAnchorWithSigner(request), {
    code: 'suite-checkpoint-anchor.key-unauthorized',
  });
});

test('external signer failures are stable and do not leak callback diagnostics or preimages', async () => {
  const value = fixture();
  const secret = '/private/custody/key material and preimage';
  await assert.rejects(
    createSuiteCheckpointAnchorWithSigner(externalRequest(value, async () => {
      const error = new Error(secret);
      error.cause = {secret};
      throw error;
    })),
    (error) => {
      assert.equal(error.code, 'suite-checkpoint-anchor.signer-failed');
      assert.equal(JSON.stringify(error).includes(secret), false);
      assert.equal(String(error.stack).includes(secret), false);
      assert.deepEqual(Object.keys(error).sort(), ['code', 'name'].sort());
      return true;
    },
  );
});

function manuallySign(subject, trustPolicy, privateKey, publicKey) {
  const trustPolicyDigest = computeSuiteCheckpointTrustPolicyDigest(trustPolicy);
  const unsigned = canonicalize({
    version: '1',
    format: 'proof-carrying-workflows.suite-checkpoint-anchor',
    subject,
    signer: {
      keyId: keyIdFromPublicKey(publicKey),
      role: 'suite-store-checkpoint-anchor',
      algorithm: 'ed25519',
      trustPolicy: {id: trustPolicy.id, generation: trustPolicy.generation, digest: trustPolicyDigest},
    },
    signature: {encoding: 'base64url', value: ''},
  });
  const preimage = Buffer.from(stableStringify(canonicalize({
    version: '1',
    format: 'proof-carrying-workflows.suite-checkpoint-anchor-signature-content',
    anchor: unsigned,
  })), 'utf8');
  return canonicalize({
    ...unsigned,
    signature: {encoding: 'base64url', value: sign(null, preimage, privateKey).toString('base64url')},
  });
}

test('signs the exact portable checkpoint deterministically and cross-binds every store identity layer', () => {
  const value = fixture();
  const again = createSuiteCheckpointAnchor(value.request);
  assert.deepEqual(again, value.anchor);
  assert.equal(value.anchor.subject.store.storeId, STORE_ID);
  assert.equal(value.anchor.subject.store.storeDigest, value.anchor.subject.checkpoint.storeDigest);
  assert.equal(value.anchor.subject.checkpointDigest, value.currentCheckpoint.digest);
  assert.deepEqual(value.anchor.subject.checkpoint, value.currentCheckpoint.checkpoint);
  assert.equal(value.anchor.subject.checkpoint.ledger.eventCount, 1);
  assert.equal(value.anchor.subject.checkpoint.ledger.headDigest, A);
  assert.equal(value.anchor.subject.checkpoint.targetHeads.length, 1);
  assert.equal(value.anchor.subject.checkpoint.claimHeads.length, 1);
  assert.equal(value.anchor.subject.checkpoint.runHeads.length, 1);
  assert.equal(JSON.stringify(value.anchor).includes('private'), false);
});

test('verifies only an explicitly supplied checkpoint and reports no policy currentness', () => {
  const value = fixture();
  const result = verifySuiteCheckpointAnchor(value.anchor, value.options);
  assert.equal(result.anchorValid, true);
  assert.equal(result.checkpointDigest, value.currentCheckpoint.digest);
  assert.equal(result.policyContext, 'external-selection');
  assert.equal(result.policyCurrentness, 'not-asserted');
  assert.equal(result.archivedMeaning, 'not-applicable');
});

test('rejects store ID, manifest digest, checkpoint digest, and full head substitutions independently', () => {
  const value = fixture();
  assert.throws(
    () => verifySuiteCheckpointAnchor(value.anchor, {...value.options, storeId: 'replacement-store'}),
    {code: 'suite-checkpoint-anchor.checkpoint-anchor-mismatch'},
  );
  const manifest = clone(value.options.checkpoint);
  manifest.storeDigest = B;
  assert.throws(
    () => verifySuiteCheckpointAnchor(value.anchor, {...value.options, checkpoint: manifest}),
    {code: 'suite-checkpoint-anchor.checkpoint-anchor-mismatch'},
  );
  assert.throws(
    () => verifySuiteCheckpointAnchor(value.anchor, {...value.options, expectedCheckpointDigest: B}),
    {code: 'suite-checkpoint-anchor.checkpoint-anchor-mismatch'},
  );
  const head = clone(value.options.checkpoint);
  head.ledger.headDigest = B;
  assert.throws(
    () => verifySuiteCheckpointAnchor(value.anchor, {...value.options, checkpoint: head}),
    {code: 'suite-checkpoint-anchor.checkpoint-anchor-mismatch'},
  );
  const targetHead = clone(value.options.checkpoint);
  targetHead.targetHeads[0].transitionDigest = A;
  assert.throws(
    () => verifySuiteCheckpointAnchor(value.anchor, {
      ...value.options,
      checkpoint: targetHead,
      expectedCheckpointDigest: computeCheckpointDigest(targetHead),
    }),
    {code: 'suite-checkpoint-anchor.subject-mismatch'},
  );
});

test('signing cannot treat a colocated policy and key as self-authorizing without the retained policy digest', () => {
  const value = fixture();
  const missing = {...value.request};
  delete missing.expectedTrustPolicyDigest;
  assert.throws(
    () => createSuiteCheckpointAnchor(missing),
    {code: 'suite-checkpoint-anchor.input-invalid'},
  );
  assert.throws(
    () => createSuiteCheckpointAnchor({...value.request, expectedTrustPolicyDigest: B}),
    {code: 'suite-checkpoint-anchor.policy-anchor-mismatch'},
  );
});

test('rejects a later valid store head against the older expected authenticated checkpoint', () => {
  const value = fixture();
  const later = checkpoint(2);
  assert.throws(
    () => verifySuiteCheckpointAnchor(value.anchor, {
      ...value.options,
      checkpoint: later.checkpoint,
      expectedCheckpointDigest: value.currentCheckpoint.digest,
    }),
    {code: 'suite-checkpoint-anchor.checkpoint-anchor-mismatch'},
  );
  assert.throws(
    () => verifySuiteCheckpointAnchor(value.anchor, {
      ...value.options,
      checkpoint: later.checkpoint,
      expectedCheckpointDigest: later.digest,
    }),
    {code: 'suite-checkpoint-anchor.subject-mismatch'},
  );
});

test('rejects wrong signing keys, wrong verification keys, and signature substitution', () => {
  const value = fixture();
  assert.throws(
    () => createSuiteCheckpointAnchor({...value.request, privateKey: value.second.privateKey}),
    {code: 'suite-checkpoint-anchor.key-unauthorized'},
  );
  const replacement = policy([policyKey(value.second.publicKey)]);
  const replacementDigest = computeSuiteCheckpointTrustPolicyDigest(replacement);
  assert.throws(
    () => verifySuiteCheckpointAnchor(value.anchor, {
      ...value.options,
      trustPolicy: replacement,
      expectedTrustPolicyDigest: replacementDigest,
    }),
    {code: 'suite-checkpoint-anchor.policy-anchor-mismatch'},
  );
  const altered = clone(value.anchor);
  altered.signature.value = `${altered.signature.value.startsWith('A') ? 'B' : 'A'}${altered.signature.value.slice(1)}`;
  assert.throws(
    () => verifySuiteCheckpointAnchor(altered, value.options),
    {code: 'suite-checkpoint-anchor.signature-invalid'},
  );
});

test('rejects a cryptographically valid anchor made by a key revoked in its exact policy', () => {
  const value = fixture();
  const revokedPolicy = policy([policyKey(value.first.publicKey, 'revoked')]);
  const revokedDigest = computeSuiteCheckpointTrustPolicyDigest(revokedPolicy);
  const subject = buildSuiteCheckpointAnchorSubject({
    storeId: STORE_ID,
    checkpoint: value.currentCheckpoint.checkpoint,
    expectedCheckpointDigest: value.currentCheckpoint.digest,
    trustPolicy: revokedPolicy,
    expectedTrustPolicyDigest: revokedDigest,
  });
  const anchor = manuallySign(subject, revokedPolicy, value.first.privateKey, value.first.publicKey);
  assert.throws(
    () => verifySuiteCheckpointAnchor(anchor, {
      storeId: STORE_ID,
      checkpoint: value.currentCheckpoint.checkpoint,
      expectedCheckpointDigest: value.currentCheckpoint.digest,
      trustPolicy: revokedPolicy,
      expectedTrustPolicyDigest: revokedDigest,
      policyContext: 'external-selection',
    }),
    {code: 'suite-checkpoint-anchor.key-unauthorized'},
  );
});

test('same-generation policy replacement fails against the separately retained policy digest', () => {
  const value = fixture();
  const replacement = policy([policyKey(value.second.publicKey)], {id: value.trustPolicy.id, generation: value.trustPolicy.generation});
  assert.notEqual(computeSuiteCheckpointTrustPolicyDigest(replacement), value.expectedTrustPolicyDigest);
  assert.throws(
    () => verifySuiteCheckpointAnchor(value.anchor, {...value.options, trustPolicy: replacement}),
    {code: 'suite-checkpoint-anchor.policy-anchor-mismatch'},
  );
  assert.throws(
    () => createSuiteCheckpointAnchor({...value.request, trustPolicy: replacement}),
    {code: 'suite-checkpoint-anchor.policy-anchor-mismatch'},
  );
});

test('rotation and revocation require an externally selected replacement policy', () => {
  const value = fixture();
  const rotatedPolicy = policy([
    policyKey(value.first.publicKey, 'revoked'),
    policyKey(value.second.publicKey),
  ], {generation: 2});
  const rotatedDigest = computeSuiteCheckpointTrustPolicyDigest(rotatedPolicy);
  assert.throws(
    () => verifySuiteCheckpointAnchor(value.anchor, {
      ...value.options,
      trustPolicy: rotatedPolicy,
      expectedTrustPolicyDigest: rotatedDigest,
    }),
    {code: 'suite-checkpoint-anchor.policy-anchor-mismatch'},
  );
  const rotatedAnchor = createSuiteCheckpointAnchor({
    ...value.request,
    trustPolicy: rotatedPolicy,
    expectedTrustPolicyDigest: rotatedDigest,
    privateKey: value.second.privateKey,
  });
  const result = verifySuiteCheckpointAnchor(rotatedAnchor, {
    ...value.options,
    trustPolicy: rotatedPolicy,
    expectedTrustPolicyDigest: rotatedDigest,
  });
  assert.equal(result.keyId, keyIdFromPublicKey(value.second.publicKey));
  assert.equal(result.policyCurrentness, 'not-asserted');
});

test('archived verification states only consistency under the explicitly supplied archived policy', () => {
  const value = fixture();
  const result = verifySuiteCheckpointAnchor(value.anchor, {...value.options, policyContext: 'archived'});
  assert.equal(result.policyContext, 'archived');
  assert.equal(result.policyCurrentness, 'not-asserted');
  assert.equal(result.archivedMeaning, 'valid-under-explicitly-supplied-archived-policy');
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes('trusted-at-signing'), false);
  assert.equal(serialized.includes('current-policy'), false);
  assert.equal(serialized.includes('latest'), false);
});

test('policy key order is a deterministic semantic set while unknown fields reject', () => {
  const first = generateKeyPairSync('ed25519');
  const second = generateKeyPairSync('ed25519');
  const left = policy([policyKey(first.publicKey), policyKey(second.publicKey)]);
  const right = policy([...left.keys].reverse());
  assert.deepEqual(canonicalSuiteCheckpointTrustPolicy(left), canonicalSuiteCheckpointTrustPolicy(right));
  assert.equal(computeSuiteCheckpointTrustPolicyDigest(left), computeSuiteCheckpointTrustPolicyDigest(right));
  assert.throws(
    () => canonicalSuiteCheckpointTrustPolicy({...left, sourcePath: '/private/repository'}),
    {code: 'suite-checkpoint-anchor.policy-invalid'},
  );
});

test('offline verification remains complete after the source store location disappears', async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'pcw-suite-anchor.')));
  const storePath = join(parent, 'store');
  let retained;
  try {
    await initializeSuiteStore({storePath, storeId: STORE_ID});
    const stored = await createStoredSuiteCheckpoint({storePath});
    const key = generateKeyPairSync('ed25519');
    const trustPolicy = policy([policyKey(key.publicKey)]);
    const expectedTrustPolicyDigest = computeSuiteCheckpointTrustPolicyDigest(trustPolicy);
    const anchor = createSuiteCheckpointAnchor({
      version: '1',
      storeId: STORE_ID,
      checkpoint: stored.checkpoint,
      expectedCheckpointDigest: stored.digest,
      trustPolicy,
      expectedTrustPolicyDigest,
      privateKey: key.privateKey,
    });
    retained = {stored, trustPolicy, expectedTrustPolicyDigest, anchor};
  } finally {
    await rm(parent, {recursive: true, force: true});
  }
  const {stored, trustPolicy, expectedTrustPolicyDigest, anchor} = retained;
  const result = verifySuiteCheckpointAnchor(anchor, {
    storeId: STORE_ID,
    checkpoint: stored.checkpoint,
    expectedCheckpointDigest: stored.digest,
    trustPolicy,
    expectedTrustPolicyDigest,
    policyContext: 'archived',
  });
  assert.equal(result.anchorValid, true);
  await assert.rejects(readFile(storePath), {code: 'ENOENT'});
});

test('portable artifacts and errors exclude private keys, paths, secrets, and raw diagnostics', () => {
  const value = fixture();
  const portable = JSON.stringify({anchor: value.anchor, result: verifySuiteCheckpointAnchor(value.anchor, value.options)});
  for (const forbidden of ['/Users/', '/private/', 'BEGIN PRIVATE KEY', 'privateKey', 'stack', 'cause']) {
    assert.equal(portable.includes(forbidden), false, forbidden);
  }
  let failure;
  try {
    verifySuiteCheckpointAnchor(value.anchor, {...value.options, policyContext: '/private/secret'});
  } catch (error) {
    failure = error;
  }
  assert.deepEqual(failure.toJSON(), {
    code: 'suite-checkpoint-anchor.input-invalid',
    message: 'The suite checkpoint anchor input is invalid.',
  });
  assert.equal(JSON.stringify(failure).includes('/private/secret'), false);
});

test('default, contracts, and verification graphs contain no filesystem, process, network, or signing capability', async () => {
  const entries = ['index.mjs', 'contracts.mjs', 'verification.mjs'];
  const visited = new Set();
  async function inspect(relative) {
    if (visited.has(relative)) return;
    visited.add(relative);
    const source = await readFile(join(PACKAGE_ROOT, 'src', relative), 'utf8');
    for (const forbidden of ['node:fs', 'node:child_process', 'node:net', 'node:http', 'node:https', 'process.', 'privateKey', './signing.mjs']) {
      assert.equal(source.includes(forbidden), false, `${relative}: ${forbidden}`);
    }
    for (const match of source.matchAll(/from '\.\/([^']+\.mjs)'/gu)) await inspect(match[1]);
  }
  for (const entry of entries) await inspect(entry);
  assert.equal(visited.has('signing.mjs'), false);
  assert.deepEqual((await readdir(join(PACKAGE_ROOT, 'src'))).filter((name) => name.includes('filesystem')), []);
});

test('package source has no private-key serialization or location-bearing output fields', async () => {
  for (const name of await readdir(join(PACKAGE_ROOT, 'src'))) {
    const source = await readFile(join(PACKAGE_ROOT, 'src', name), 'utf8');
    for (const forbidden of ['sourcePath:', 'repositoryPath:', 'storePath:', 'rawDiagnostics']) {
      assert.equal(source.includes(forbidden), false, `${name}: ${forbidden}`);
    }
  }
});
