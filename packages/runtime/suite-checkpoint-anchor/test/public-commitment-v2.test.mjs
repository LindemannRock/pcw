/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync, sign} from 'node:crypto';
import test from 'node:test';

import {stableStringify} from '@proof-carrying-workflows/kernel';
import {keyIdFromPublicKey, publicKeyRecordFromKey} from '@proof-carrying-workflows/authenticated-provenance/keys';
import {createStoreManifest} from '@proof-carrying-workflows/suite-store/contracts';
import {buildSuiteCheckpoint} from '@proof-carrying-workflows/suite-store/evaluation';

import {
  buildSuitePublicCheckpointAnchorSubject,
  canonicalSuitePublicCheckpointTrustPolicy,
  computeSuitePublicCheckpointTrustPolicyDigest,
} from '../src/public-contracts-v2.mjs';
import {createSuitePublicCheckpointAnchorWithSigner} from '../src/public-external-signing-v2.mjs';
import {
  buildSuiteCheckpointTargetInclusionProof,
  buildSuiteCheckpointTargetLeaves,
  computeSuiteCheckpointTargetMerkleRoot,
  verifySuiteCheckpointTargetInclusionProof,
} from '../src/public-merkle-v2.mjs';
import {
  verifySuitePublicCheckpointAnchor,
  verifySuitePublicCheckpointAnchorSignature,
} from '../src/public-verification-v2.mjs';

const STORE_ID = 'private-suite-store';
const PURPOSE = 'non-production-pilot';
const NOT_AFTER = '2026-09-01T00:00:00Z';
const EVALUATION_TIME = '2026-08-15T00:00:00Z';

function digest(character) {
  return `sha256:${character.repeat(64)}`;
}

function checkpointWithTargets(count) {
  const targetHeads = new Map();
  const claimHeads = new Map();
  const runHeads = new Map();
  for (let index = 0; index < count; index += 1) {
    const suffix = String(index).padStart(2, '0');
    const targetId = `target-${suffix}`;
    targetHeads.set(targetId, {
      targetId,
      snapshot: `snapshot-${suffix}`,
      transitionDigest: digest(((index + 1) % 16).toString(16)),
    });
    claimHeads.set(`${targetId}\u0000audit\u0000current`, {
      targetId,
      workflowId: 'audit',
      claimId: 'current',
      claimDigest: digest(((index + 2) % 16).toString(16)),
    });
    runHeads.set(`${targetId}\u0000run-${suffix}`, {
      targetId,
      runId: `run-${suffix}`,
      runDigest: digest(((index + 3) % 16).toString(16)),
    });
  }
  return buildSuiteCheckpoint({
    manifest: createStoreManifest(STORE_ID),
    eventCount: count === 0 ? 0 : count * 3,
    ledgerHeadDigest: count === 0 ? null : digest('f'),
    targetHeads,
    claimHeads,
    runHeads,
  });
}

function independentLeafHash(leaf) {
  return createHash('sha256').update(Buffer.concat([
    Buffer.from([0]),
    Buffer.from(stableStringify(leaf), 'utf8'),
  ])).digest();
}

function independentNodeHash(left, right) {
  return createHash('sha256').update(Buffer.concat([Buffer.from([1]), left, right])).digest();
}

function expectedRoots(leaves) {
  const hashes = leaves.map(independentLeafHash);
  return {
    0: createHash('sha256').update(Buffer.alloc(0)).digest('hex'),
    1: hashes[0]?.toString('hex'),
    2: hashes.length >= 2 ? independentNodeHash(hashes[0], hashes[1]).toString('hex') : null,
    3: hashes.length >= 3
      ? independentNodeHash(independentNodeHash(hashes[0], hashes[1]), hashes[2]).toString('hex')
      : null,
    4: hashes.length >= 4
      ? independentNodeHash(
        independentNodeHash(hashes[0], hashes[1]),
        independentNodeHash(hashes[2], hashes[3]),
      ).toString('hex')
      : null,
    5: hashes.length >= 5
      ? independentNodeHash(
        independentNodeHash(
          independentNodeHash(hashes[0], hashes[1]),
          independentNodeHash(hashes[2], hashes[3]),
        ),
        hashes[4],
      ).toString('hex')
      : null,
  };
}

function fixture() {
  const keys = generateKeyPairSync('ed25519');
  const keyId = keyIdFromPublicKey(keys.publicKey);
  const trustPolicy = {
    version: '2',
    format: 'proof-carrying-workflows.suite-public-checkpoint-anchor-trust-policy',
    id: 'public-pilot-policy',
    generation: 1,
    keys: [{
      keyId,
      algorithm: 'ed25519',
      publicKey: publicKeyRecordFromKey(keys.publicKey),
      roles: ['suite-store-public-checkpoint-anchor'],
      status: 'active',
      purpose: PURPOSE,
      notAfter: NOT_AFTER,
    }],
  };
  const checkpoint = checkpointWithTargets(5);
  return {
    keys,
    keyId,
    trustPolicy,
    expectedTrustPolicyDigest: computeSuitePublicCheckpointTrustPolicyDigest(trustPolicy),
    checkpoint,
  };
}

test('RFC 6962 tree construction has independent empty, single, balanced, and odd-size vectors', () => {
  const five = checkpointWithTargets(5);
  const leaves = buildSuiteCheckpointTargetLeaves(five.checkpoint);
  const expected = expectedRoots(leaves);
  for (const size of [0, 1, 2, 3, 4, 5]) {
    const value = checkpointWithTargets(size);
    assert.equal(
      computeSuiteCheckpointTargetMerkleRoot(value.checkpoint).rootDigest,
      `sha256:${expected[size]}`,
      `tree size ${size}`,
    );
  }
});

test('every inclusion path for tree sizes one through nine verifies and exact proof shape is non-malleable', () => {
  for (let size = 1; size <= 9; size += 1) {
    const {checkpoint} = checkpointWithTargets(size);
    const root = computeSuiteCheckpointTargetMerkleRoot(checkpoint);
    for (let index = 0; index < size; index += 1) {
      const targetId = `target-${String(index).padStart(2, '0')}`;
      const proof = buildSuiteCheckpointTargetInclusionProof(checkpoint, targetId);
      const result = verifySuiteCheckpointTargetInclusionProof(proof, {
        expectedRootDigest: root.rootDigest,
        expectedTargetId: targetId,
      });
      assert.equal(result.inclusionValid, true);
      assert.equal(result.nonInclusion, 'not-proved');
      assert.equal(proof.treeSize, size);
      assert.equal(proof.leafIndex, index);

      const extra = structuredClone(proof);
      extra.siblings.push(digest('a'));
      assert.throws(() => verifySuiteCheckpointTargetInclusionProof(extra, {
        expectedRootDigest: root.rootDigest,
        expectedTargetId: targetId,
      }));
      assert.throws(() => verifySuiteCheckpointTargetInclusionProof(proof, {
        expectedRootDigest: root.rootDigest,
        expectedTargetId: `${targetId}-substitute`,
      }));
    }
  }
});

test('target leaves are deterministic groups and a selective proof reveals only its selected target', () => {
  const {checkpoint} = checkpointWithTargets(3);
  const proof = buildSuiteCheckpointTargetInclusionProof(checkpoint, 'target-01');
  assert.equal(proof.leaf.targetId, 'target-01');
  assert.equal(proof.leaf.targetHead.snapshot, 'snapshot-01');
  assert.deepEqual(proof.leaf.claimHeads.map(({workflowId}) => workflowId), ['audit']);
  assert.deepEqual(proof.leaf.runHeads.map(({runId}) => runId), ['run-01']);
  const serialized = JSON.stringify(proof);
  for (const hidden of ['target-00', 'target-02', 'snapshot-00', 'snapshot-02', 'run-00', 'run-02']) {
    assert.equal(serialized.includes(hidden), false);
  }
  assert.throws(() => buildSuiteCheckpointTargetInclusionProof(checkpoint, 'target-absent'));
});

test('public subject commits to the exact private checkpoint and target tree without embedding private identifiers', () => {
  const value = fixture();
  const subject = buildSuitePublicCheckpointAnchorSubject({
    storeId: STORE_ID,
    checkpoint: value.checkpoint.checkpoint,
    expectedCheckpointDigest: value.checkpoint.digest,
    trustPolicy: value.trustPolicy,
    expectedTrustPolicyDigest: value.expectedTrustPolicyDigest,
  });
  assert.equal(subject.checkpointCommitment.checkpointDigest, value.checkpoint.digest);
  assert.equal(subject.checkpointCommitment.targetTree.treeSize, 5);
  const serialized = JSON.stringify(subject);
  for (const hidden of [
    STORE_ID, 'ledger', 'eventCount', 'headDigest', 'targetId', 'workflowId', 'claimId',
    'runId', 'snapshot-00', 'target-00', 'audit', 'run-00',
  ]) assert.equal(serialized.includes(hidden), false, hidden);
});

test('v2 signing requires independently expected non-production purpose, expiry, and unexpired caller time', async () => {
  const value = fixture();
  const base = {
    version: '2',
    storeId: STORE_ID,
    checkpoint: value.checkpoint.checkpoint,
    expectedCheckpointDigest: value.checkpoint.digest,
    trustPolicy: value.trustPolicy,
    expectedTrustPolicyDigest: value.expectedTrustPolicyDigest,
    expectedSignerKeyId: value.keyId,
    expectedKeyPurpose: PURPOSE,
    expectedKeyNotAfter: NOT_AFTER,
    evaluationTime: EVALUATION_TIME,
    signer: async (preimage) => sign(null, preimage, value.keys.privateKey),
  };
  const anchor = await createSuitePublicCheckpointAnchorWithSigner(base);
  assert.equal(anchor.signer.purpose, PURPOSE);
  assert.equal(anchor.signer.notAfter, NOT_AFTER);

  const options = {
    storeId: STORE_ID,
    checkpoint: value.checkpoint.checkpoint,
    expectedCheckpointDigest: value.checkpoint.digest,
    trustPolicy: value.trustPolicy,
    expectedTrustPolicyDigest: value.expectedTrustPolicyDigest,
    expectedKeyPurpose: PURPOSE,
    expectedKeyNotAfter: NOT_AFTER,
    evaluationTime: EVALUATION_TIME,
    policyContext: 'external-selection',
  };
  const verified = verifySuitePublicCheckpointAnchor(anchor, options);
  assert.equal(verified.timeSource, 'caller-supplied-not-trusted');
  assert.equal(verified.policyAuthorized, true);

  const compact = verifySuitePublicCheckpointAnchorSignature(anchor, {
    trustPolicy: value.trustPolicy,
    expectedTrustPolicyDigest: value.expectedTrustPolicyDigest,
    expectedKeyPurpose: PURPOSE,
    expectedKeyNotAfter: NOT_AFTER,
    evaluationTime: EVALUATION_TIME,
    policyContext: 'external-selection',
  });
  assert.equal(compact.checkpointPayloadMatched, 'not-asserted');

  for (const mutate of [
    (request) => { request.expectedKeyPurpose = 'production'; },
    (request) => { request.expectedKeyNotAfter = '2026-09-02T00:00:00Z'; },
    (request) => { request.evaluationTime = NOT_AFTER; },
    (request) => { request.evaluationTime = '2026-09-02T00:00:00Z'; },
  ]) {
    const request = {...base};
    mutate(request);
    await assert.rejects(createSuitePublicCheckpointAnchorWithSigner(request));
  }
});

test('valid signatures reject checkpoint, store, tree, policy, purpose, expiry, and signer substitution', async () => {
  const value = fixture();
  const request = {
    version: '2', storeId: STORE_ID, checkpoint: value.checkpoint.checkpoint,
    expectedCheckpointDigest: value.checkpoint.digest, trustPolicy: value.trustPolicy,
    expectedTrustPolicyDigest: value.expectedTrustPolicyDigest, expectedSignerKeyId: value.keyId,
    expectedKeyPurpose: PURPOSE, expectedKeyNotAfter: NOT_AFTER, evaluationTime: EVALUATION_TIME,
    signer: async (preimage) => sign(null, preimage, value.keys.privateKey),
  };
  const anchor = await createSuitePublicCheckpointAnchorWithSigner(request);
  const mutations = [
    (copy) => { copy.subject.storeCommitment = digest('a'); },
    (copy) => { copy.subject.checkpointCommitment.checkpointDigest = digest('b'); },
    (copy) => { copy.subject.checkpointCommitment.targetTree.rootDigest = digest('c'); },
    (copy) => { copy.subject.checkpointCommitment.targetTree.treeSize -= 1; },
    (copy) => { copy.signer.purpose = 'production'; },
    (copy) => { copy.signer.notAfter = '2026-09-02T00:00:00Z'; },
    (copy) => { copy.signer.keyId = `ed25519:${digest('d')}`; },
  ];
  for (const mutate of mutations) {
    const copy = structuredClone(anchor);
    mutate(copy);
    assert.throws(() => verifySuitePublicCheckpointAnchorSignature(copy, {
      trustPolicy: value.trustPolicy,
      expectedTrustPolicyDigest: value.expectedTrustPolicyDigest,
      expectedKeyPurpose: PURPOSE,
      expectedKeyNotAfter: NOT_AFTER,
      evaluationTime: EVALUATION_TIME,
      policyContext: 'external-selection',
    }));
  }
});

test('v2 policy canonicalizes key-set order but rejects malformed purpose and noncanonical or invalid expiry instants', () => {
  const first = fixture();
  const secondKeys = generateKeyPairSync('ed25519');
  const secondKey = {
    keyId: keyIdFromPublicKey(secondKeys.publicKey),
    algorithm: 'ed25519',
    publicKey: publicKeyRecordFromKey(secondKeys.publicKey),
    roles: ['suite-store-public-checkpoint-anchor'],
    status: 'active',
    purpose: PURPOSE,
    notAfter: NOT_AFTER,
  };
  const reversed = structuredClone(first.trustPolicy);
  reversed.keys = [secondKey, ...reversed.keys];
  const canonical = canonicalSuitePublicCheckpointTrustPolicy(reversed);
  assert.deepEqual(canonical.keys.map(({keyId}) => keyId), [...canonical.keys.map(({keyId}) => keyId)].sort());

  for (const notAfter of [
    '2026-09-01T00:00:00.000Z',
    '2026-09-01T02:00:00+02:00',
    '2026-02-30T00:00:00Z',
    '2026-13-01T00:00:00Z',
    'not-a-time',
  ]) {
    const policy = structuredClone(first.trustPolicy);
    policy.keys[0].notAfter = notAfter;
    assert.throws(() => canonicalSuitePublicCheckpointTrustPolicy(policy));
  }
  const wrongPurpose = structuredClone(first.trustPolicy);
  wrongPurpose.keys[0].purpose = 'production';
  assert.throws(() => canonicalSuitePublicCheckpointTrustPolicy(wrongPurpose));
});
