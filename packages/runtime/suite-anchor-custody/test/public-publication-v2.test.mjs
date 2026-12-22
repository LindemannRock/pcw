/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {generateKeyPairSync, sign} from 'node:crypto';
import test from 'node:test';

import {keyIdFromPublicKey, publicKeyRecordFromKey} from '@proof-carrying-workflows/authenticated-provenance/keys';
import {computeSuitePublicCheckpointTrustPolicyDigest} from '@proof-carrying-workflows/suite-checkpoint-anchor/public-contracts-v2';
import {createStoreManifest} from '@proof-carrying-workflows/suite-store/contracts';
import {buildSuiteCheckpoint} from '@proof-carrying-workflows/suite-store/evaluation';

import {
  canonicalSuitePublicAnchorPublication,
  computeSuitePublicAnchorPublicationDigest,
} from '../src/public-contracts-v2.mjs';
import {createSuitePublicAnchorPublication} from '../src/public-publication-v2.mjs';
import {
  verifySuitePublicAnchorPublication,
  verifySuitePublicAnchorPublicationChain,
  verifySuitePublicAnchorPublicationSignature,
} from '../src/public-verification-v2.mjs';

const STORE_ID = 'suite-private-store';
const PURPOSE = 'non-production-pilot';
const NOT_AFTER = '2026-09-01T00:00:00Z';
const EVALUATION_TIME = '2026-08-15T00:00:00Z';

function d(character) {
  return `sha256:${character.repeat(64)}`;
}

function checkpoint(sequence) {
  const targetId = 'craft-plugin:public-identity';
  return buildSuiteCheckpoint({
    manifest: createStoreManifest(STORE_ID),
    eventCount: sequence,
    ledgerHeadDigest: d(sequence === 1 ? 'a' : 'b'),
    targetHeads: new Map([[targetId, {
      targetId,
      snapshot: `private-git-snapshot-${sequence}`,
      transitionDigest: d('c'),
    }]]),
    claimHeads: new Map([[`${targetId}\u0000release\u0000ready`, {
      targetId,
      workflowId: 'release',
      claimId: 'ready',
      claimDigest: d('d'),
    }]]),
    runHeads: new Map([[`${targetId}\u0000private-run-${sequence}`, {
      targetId,
      runId: `private-run-${sequence}`,
      runDigest: d('e'),
    }]]),
  });
}

async function fixture() {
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
  const expectedTrustPolicyDigest = computeSuitePublicCheckpointTrustPolicyDigest(trustPolicy);
  const signer = async (preimage) => sign(null, preimage, keys.privateKey);
  const firstCheckpoint = checkpoint(1);
  const first = await createSuitePublicAnchorPublication({
    version: '2', sequence: 1, expectedPreviousPublicationDigest: null, storeId: STORE_ID,
    checkpoint: firstCheckpoint.checkpoint, expectedCheckpointDigest: firstCheckpoint.digest,
    trustPolicy, expectedTrustPolicyDigest, expectedSignerKeyId: keyId,
    expectedKeyPurpose: PURPOSE, expectedKeyNotAfter: NOT_AFTER,
    evaluationTime: EVALUATION_TIME, signer,
  });
  const firstDigest = computeSuitePublicAnchorPublicationDigest(first);
  const secondCheckpoint = checkpoint(2);
  const second = await createSuitePublicAnchorPublication({
    version: '2', sequence: 2, expectedPreviousPublicationDigest: firstDigest, storeId: STORE_ID,
    checkpoint: secondCheckpoint.checkpoint, expectedCheckpointDigest: secondCheckpoint.digest,
    trustPolicy, expectedTrustPolicyDigest, expectedSignerKeyId: keyId,
    expectedKeyPurpose: PURPOSE, expectedKeyNotAfter: NOT_AFTER,
    evaluationTime: EVALUATION_TIME, signer,
  });
  const secondDigest = computeSuitePublicAnchorPublicationDigest(second);
  return {
    trustPolicy, expectedTrustPolicyDigest, firstCheckpoint, secondCheckpoint,
    first, second, firstDigest, secondDigest,
  };
}

function publicOptions(f, publication, digest) {
  return {
    expectedPublicationDigest: digest,
    expectedSequence: publication.sequence,
    expectedPreviousPublicationDigest: publication.previousPublicationDigest,
    expectedStoreCommitment: publication.storeCommitment,
    expectedCheckpointCommitment: publication.checkpointCommitment,
    trustPolicy: f.trustPolicy,
    expectedTrustPolicyDigest: f.expectedTrustPolicyDigest,
    expectedKeyPurpose: PURPOSE,
    expectedKeyNotAfter: NOT_AFTER,
    evaluationTime: EVALUATION_TIME,
    policyContext: 'external-selection',
  };
}

test('public publication contains only compact commitments, chain fields, policy reference, and signed anchor', async () => {
  const f = await fixture();
  const publication = canonicalSuitePublicAnchorPublication(f.second);
  assert.deepEqual(Object.keys(publication).sort(), [
    'anchor', 'checkpointCommitment', 'format', 'previousPublicationDigest', 'sequence',
    'storeCommitment', 'trustPolicy', 'version',
  ]);
  const serialized = JSON.stringify(publication);
  for (const hidden of [
    STORE_ID, 'eventCount', 'headDigest', 'targetId', 'workflowId', 'claimId', 'runId',
    'private-git-snapshot', 'public-identity', 'release', 'ready', 'private-run',
  ]) assert.equal(serialized.includes(hidden), false, hidden);
  assert.equal(serialized.includes('notAfter'), true);
  assert.equal(serialized.includes(PURPOSE), true);
});

test('public-only verification is explicitly distinct from exact private checkpoint verification', async () => {
  const f = await fixture();
  const publicResult = verifySuitePublicAnchorPublicationSignature(
    f.second,
    publicOptions(f, f.second, f.secondDigest),
  );
  assert.equal(publicResult.verificationContext, 'public-commitment-signature-only');
  assert.equal(publicResult.privateCheckpointMatched, 'not-asserted');

  const fullResult = verifySuitePublicAnchorPublication(f.second, {
    ...publicOptions(f, f.second, f.secondDigest),
    storeId: STORE_ID,
    checkpoint: f.secondCheckpoint.checkpoint,
    expectedCheckpointDigest: f.secondCheckpoint.digest,
  });
  assert.equal(fullResult.verificationContext, 'expected-private-checkpoint-publication');
  assert.equal(fullResult.privateCheckpointMatched, true);
});

test('compact publication rejects every commitment, predecessor, policy, and anchor substitution', async () => {
  const f = await fixture();
  const mutations = [
    (value) => { value.storeCommitment = d('1'); },
    (value) => { value.checkpointCommitment.checkpointDigest = d('2'); },
    (value) => { value.checkpointCommitment.targetTree.rootDigest = d('3'); },
    (value) => { value.checkpointCommitment.targetTree.treeSize += 1; },
    (value) => { value.trustPolicy.digest = d('4'); },
    (value) => { value.anchor.digest = d('5'); },
    (value) => { value.anchor.value = structuredClone(f.first.anchor.value); },
  ];
  for (const mutate of mutations) {
    const value = structuredClone(f.second);
    mutate(value);
    assert.throws(() => canonicalSuitePublicAnchorPublication(value));
  }
  const fork = structuredClone(f.second);
  fork.previousPublicationDigest = d('6');
  assert.throws(() => verifySuitePublicAnchorPublicationSignature(
    fork,
    publicOptions(f, f.second, f.secondDigest),
  ));
});

test('public chain rejects prefixes, gaps, reordering, forks, store substitution, and missing policy selections', async () => {
  const f = await fixture();
  const selection = (publicationDigest) => ({
    publicationDigest,
    trustPolicy: f.trustPolicy,
    expectedTrustPolicyDigest: f.expectedTrustPolicyDigest,
    expectedKeyPurpose: PURPOSE,
    expectedKeyNotAfter: NOT_AFTER,
    evaluationTime: EVALUATION_TIME,
    policyContext: 'external-selection',
  });
  const result = verifySuitePublicAnchorPublicationChain([f.first, f.second], {
    expectedHeadPublicationDigest: f.secondDigest,
    policySelections: [selection(f.firstDigest), selection(f.secondDigest)],
  });
  assert.equal(result.headMatched, true);
  assert.equal(result.privateCheckpointProgression, 'not-asserted');

  assert.throws(() => verifySuitePublicAnchorPublicationChain([f.first], {
    expectedHeadPublicationDigest: f.secondDigest,
    policySelections: [selection(f.firstDigest)],
  }));
  for (const values of [[f.second], [f.second, f.first], [f.first, f.first]]) {
    assert.throws(() => verifySuitePublicAnchorPublicationChain(values, {
      expectedHeadPublicationDigest: f.secondDigest,
      policySelections: [selection(f.firstDigest), selection(f.secondDigest)],
    }));
  }
});
