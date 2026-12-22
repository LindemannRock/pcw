/** @copyright Copyright (c) 2026 LindemannRock */
import {generateKeyPairSync, sign} from 'node:crypto';

import {keyIdFromPublicKey, publicKeyRecordFromKey} from '@proof-carrying-workflows/authenticated-provenance/keys';
import {computeSuiteCheckpointTrustPolicyDigest} from '@proof-carrying-workflows/suite-checkpoint-anchor/contracts';
import {buildSuiteCheckpoint} from '@proof-carrying-workflows/suite-store/evaluation';
import {createStoreManifest} from '@proof-carrying-workflows/suite-store/contracts';

import {computeSuiteAnchorPublicationDigest} from '../src/contracts.mjs';
import {createSuiteAnchorPublication} from '../src/publication.mjs';

export const STORE_ID = 'suite-custody-test';

function policyKey(publicKey) {
  return {
    keyId: keyIdFromPublicKey(publicKey),
    algorithm: 'ed25519',
    publicKey: publicKeyRecordFromKey(publicKey),
    roles: ['suite-store-checkpoint-anchor'],
    status: 'active',
  };
}

export async function custodyFixture() {
  const keys = generateKeyPairSync('ed25519');
  const trustPolicy = {
    version: '1',
    format: 'proof-carrying-workflows.suite-checkpoint-anchor-trust-policy',
    id: 'suite-custody-policy',
    generation: 7,
    keys: [policyKey(keys.publicKey)],
  };
  const expectedTrustPolicyDigest = computeSuiteCheckpointTrustPolicyDigest(trustPolicy);
  const signer = async (preimage) => sign(null, preimage, keys.privateKey);
  const firstCheckpoint = buildSuiteCheckpoint({
    manifest: createStoreManifest(STORE_ID),
    eventCount: 0,
    ledgerHeadDigest: null,
    targetHeads: new Map(),
    claimHeads: new Map(),
    runHeads: new Map(),
  });
  const first = await createSuiteAnchorPublication({
    version: '1',
    sequence: 1,
    expectedPreviousPublicationDigest: null,
    storeId: STORE_ID,
    checkpoint: firstCheckpoint.checkpoint,
    expectedCheckpointDigest: firstCheckpoint.digest,
    trustPolicy,
    expectedTrustPolicyDigest,
    expectedSignerKeyId: keyIdFromPublicKey(keys.publicKey),
    signer,
  });
  const firstDigest = computeSuiteAnchorPublicationDigest(first);
  const secondCheckpoint = buildSuiteCheckpoint({
    manifest: createStoreManifest(STORE_ID),
    eventCount: 1,
    ledgerHeadDigest: `sha256:${'a'.repeat(64)}`,
    targetHeads: new Map(),
    claimHeads: new Map(),
    runHeads: new Map(),
  });
  const second = await createSuiteAnchorPublication({
    version: '1',
    sequence: 2,
    expectedPreviousPublicationDigest: firstDigest,
    storeId: STORE_ID,
    checkpoint: secondCheckpoint.checkpoint,
    expectedCheckpointDigest: secondCheckpoint.digest,
    trustPolicy,
    expectedTrustPolicyDigest,
    expectedSignerKeyId: keyIdFromPublicKey(keys.publicKey),
    signer,
  });
  const secondDigest = computeSuiteAnchorPublicationDigest(second);
  const selections = [first, second].map((publication) => ({
    publicationDigest: computeSuiteAnchorPublicationDigest(publication),
    trustPolicy,
    expectedTrustPolicyDigest,
    policyContext: 'external-selection',
  }));
  return {
    keys,
    trustPolicy,
    expectedTrustPolicyDigest,
    signer,
    firstCheckpoint,
    secondCheckpoint,
    first,
    second,
    firstDigest,
    secondDigest,
    selections,
  };
}

export function verificationOptions(fixture, which = 'second') {
  const publication = fixture[which];
  const checkpoint = fixture[`${which}Checkpoint`];
  return {
    expectedPublicationDigest: fixture[`${which}Digest`],
    storeId: STORE_ID,
    checkpoint: checkpoint.checkpoint,
    expectedCheckpointDigest: checkpoint.digest,
    trustPolicy: fixture.trustPolicy,
    expectedTrustPolicyDigest: fixture.expectedTrustPolicyDigest,
    expectedSequence: publication.sequence,
    expectedPreviousPublicationDigest: publication.previousPublicationDigest,
    policyContext: 'external-selection',
  };
}
