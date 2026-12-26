/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {generateKeyPairSync, sign} from 'node:crypto';
import {access, mkdtemp, realpath, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {delimiter, join, resolve} from 'node:path';
import test from 'node:test';

import {keyIdFromPublicKey, publicKeyRecordFromKey} from '@proof-carrying-workflows/authenticated-provenance/keys';
import {computeSuiteCheckpointTrustPolicyDigest} from '@proof-carrying-workflows/suite-checkpoint-anchor/contracts';

import {runLocalSuiteAnchorCustodyPreflight} from '../src/preflight.mjs';
import {publishWithOneExactRecovery} from '../src/recovery.mjs';

async function findGit() {
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    if (directory.length === 0) continue;
    const candidate = resolve(directory, 'git');
    try {
      await access(candidate);
      return realpath(candidate);
    } catch {}
  }
  throw new Error('git unavailable');
}

test('local preflight composes signing, custody, Git publication, deletion, and offline verification without a target or store', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-custody-scenario-test.')));
  try {
    const keys = generateKeyPairSync('ed25519');
    const trustPolicy = {
      version: '1',
      format: 'proof-carrying-workflows.suite-checkpoint-anchor-trust-policy',
      id: 'scenario-custody-policy',
      generation: 1,
      keys: [{
        keyId: keyIdFromPublicKey(keys.publicKey),
        algorithm: 'ed25519',
        publicKey: publicKeyRecordFromKey(keys.publicKey),
        roles: ['suite-store-checkpoint-anchor'],
        status: 'active',
      }],
    };
    const expectedTrustPolicyDigest = computeSuiteCheckpointTrustPolicyDigest(trustPolicy);
    const request = {
      gitExecutable: await findGit(),
      temporaryParent: root,
      signing: {
        trustPolicy,
        expectedTrustPolicyDigest,
        expectedSignerKeyId: keyIdFromPublicKey(keys.publicKey),
        signer: async (preimage) => sign(null, preimage, keys.privateKey),
      },
    };
    const first = await runLocalSuiteAnchorCustodyPreflight(request);
    const second = await runLocalSuiteAnchorCustodyPreflight(request);
    assert.deepEqual(second, first);
    assert.equal(first.publicationCount, 2);
    assert.equal(first.expectedHeadMatched, true);
    assert.equal(first.providerCheckoutDeletedBeforeVerification, true);
    assert.equal(first.repositoryAccessed, false);
    assert.equal(first.storeAccessed, false);
    assert.equal(first.targetAccessed, false);
    assert.equal(first.providerScope, 'local-bare-repository');
    assert.equal(first.remoteDurability, 'not-asserted');
    assert.equal(first.rollbackResistance, 'not-asserted');
    assert.equal(first.policyCurrentness, 'not-asserted');
    assert.equal(first.domainCurrentness, 'not-asserted');
    assert.equal(first.pilotQualification, false);
    assert.equal(first.certification, 'not-issued');
    assert.equal(JSON.stringify(first).includes(root), false);
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});

test('local preflight retries one ambiguous pending append exactly once', async () => {
  const calls = [];
  const request = Object.freeze({publication: 'exact'});
  const result = await publishWithOneExactRecovery(request, async (received) => {
    calls.push(received);
    return calls.length === 1 ? {outcome: 'pending'} : {outcome: 'published'};
  });
  assert.deepEqual(result, {outcome: 'published'});
  assert.deepEqual(calls, [request, request]);
});

test('local preflight does not broaden recovery beyond one exact retry', async () => {
  let calls = 0;
  const result = await publishWithOneExactRecovery({publication: 'exact'}, async () => {
    calls += 1;
    return {outcome: 'pending'};
  });
  assert.deepEqual(result, {outcome: 'pending'});
  assert.equal(calls, 2);
});
