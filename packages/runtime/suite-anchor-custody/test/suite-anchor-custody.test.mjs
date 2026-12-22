/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

import {createStoreManifest} from '@proof-carrying-workflows/suite-store/contracts';
import {buildSuiteCheckpoint} from '@proof-carrying-workflows/suite-store/evaluation';

import {
  canonicalSuiteAnchorProviderReceipt,
  canonicalSuiteAnchorPublication,
  computeSuiteAnchorPublicationDigest,
} from '../src/contracts.mjs';
import {createSuiteAnchorPublication, publishSuiteAnchorPublication} from '../src/publication.mjs';
import {
  verifyHistoricalSuiteAnchorPublicationChain,
  verifySuiteAnchorPublication,
  verifySuiteAnchorPublicationChain,
} from '../src/verification.mjs';
import {custodyFixture, verificationOptions} from './support.mjs';

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function clone(value) {
  return structuredClone(value);
}

test('canonical publication cross-binds the complete store, checkpoint, policy, anchor, sequence, and predecessor', async () => {
  const fixture = await custodyFixture();
  const publication = canonicalSuiteAnchorPublication(fixture.second);
  assert.equal(publication.sequence, 2);
  assert.equal(publication.previousPublicationDigest, fixture.firstDigest);
  assert.deepEqual(publication.checkpoint.value, fixture.secondCheckpoint.checkpoint);
  assert.equal(publication.checkpoint.digest, fixture.secondCheckpoint.digest);
  assert.equal(publication.trustPolicy.digest, fixture.expectedTrustPolicyDigest);
  assert.equal(publication.anchor.value.subject.checkpointDigest, fixture.secondCheckpoint.digest);
  assert.equal(computeSuiteAnchorPublicationDigest(publication), fixture.secondDigest);
});

test('expected publication verification rejects a valid older publication and every expected-head substitution', async () => {
  const fixture = await custodyFixture();
  const result = verifySuiteAnchorPublication(fixture.second, verificationOptions(fixture));
  assert.equal(result.headMatched, true);
  assert.equal(result.rollbackResistance, 'not-asserted');
  assert.equal(result.policyCurrentness, 'not-asserted');
  assert.equal(result.domainCurrentness, 'not-asserted');
  assert.equal(result.certification, 'not-issued');

  for (const mutate of [
    (options) => { options.expectedPublicationDigest = fixture.firstDigest; },
    (options) => { options.expectedCheckpointDigest = fixture.firstCheckpoint.digest; },
    (options) => { options.expectedSequence = 1; },
    (options) => { options.expectedPreviousPublicationDigest = `sha256:${'b'.repeat(64)}`; },
  ]) {
    const options = verificationOptions(fixture);
    mutate(options);
    assert.throws(() => verifySuiteAnchorPublication(fixture.second, options));
  }
  assert.throws(() => verifySuiteAnchorPublication(fixture.first, verificationOptions(fixture)));
});

test('publication rejects self-consistent store, checkpoint, policy, anchor, and digest substitutions', async () => {
  const fixture = await custodyFixture();
  const mutations = [
    (value) => { value.store.storeId = 'substitute'; },
    (value) => { value.checkpoint.digest = fixture.firstCheckpoint.digest; },
    (value) => { value.checkpoint.value = clone(fixture.firstCheckpoint.checkpoint); },
    (value) => { value.trustPolicy.id = 'substitute-policy'; },
    (value) => { value.trustPolicy.generation += 1; },
    (value) => { value.anchor.value = clone(fixture.first.anchor.value); },
    (value) => { value.anchor.digest = fixture.first.anchor.digest; },
  ];
  for (const mutate of mutations) {
    const value = clone(fixture.second);
    mutate(value);
    assert.throws(() => canonicalSuiteAnchorPublication(value));
  }
});

test('chain verification rejects replay, fork, gap, reorder, malformed genesis, and valid-prefix rollback', async () => {
  const fixture = await custodyFixture();
  const result = verifySuiteAnchorPublicationChain([fixture.first, fixture.second], {
    expectedHeadPublicationDigest: fixture.secondDigest,
    policySelections: fixture.selections,
  });
  assert.equal(result.headPublicationDigest, fixture.secondDigest);
  assert.equal(result.rollbackResistance, 'not-asserted');

  assert.throws(() => verifySuiteAnchorPublicationChain([fixture.first], {
    expectedHeadPublicationDigest: fixture.secondDigest,
    policySelections: fixture.selections.slice(0, 1),
  }), {code: 'suite-anchor-custody.expected-head-mismatch'});
  for (const chain of [
    [fixture.first, fixture.first],
    [fixture.second, fixture.first],
    [fixture.second],
  ]) {
    assert.throws(() => verifyHistoricalSuiteAnchorPublicationChain(chain, fixture.selections));
  }
  const fork = clone(fixture.second);
  fork.previousPublicationDigest = `sha256:${'d'.repeat(64)}`;
  assert.throws(() => verifyHistoricalSuiteAnchorPublicationChain([fixture.first, fork], fixture.selections));
  const badGenesis = clone(fixture.first);
  badGenesis.previousPublicationDigest = fixture.firstDigest;
  assert.throws(() => canonicalSuiteAnchorPublication(badGenesis));
});

test('historical consistency is explicitly non-anchored and makes no rollback claim', async () => {
  const fixture = await custodyFixture();
  const result = verifyHistoricalSuiteAnchorPublicationChain(
    [fixture.first, fixture.second],
    fixture.selections,
  );
  assert.equal(result.verificationContext, 'historical-consistency-only');
  assert.equal(result.expectedHeadPublicationDigest, null);
  assert.equal(result.headMatched, 'not-asserted');
  assert.equal(result.rollbackResistance, 'not-asserted');
});

test('one publication chain cannot switch stores or move its suite checkpoint backward', async () => {
  const fixture = await custodyFixture();
  const foreignCheckpoint = buildSuiteCheckpoint({
    manifest: createStoreManifest('foreign-suite'),
    eventCount: 2,
    ledgerHeadDigest: `sha256:${'e'.repeat(64)}`,
    targetHeads: new Map(),
    claimHeads: new Map(),
    runHeads: new Map(),
  });
  const foreign = await createSuiteAnchorPublication({
    version: '1',
    sequence: 2,
    expectedPreviousPublicationDigest: fixture.firstDigest,
    storeId: 'foreign-suite',
    checkpoint: foreignCheckpoint.checkpoint,
    expectedCheckpointDigest: foreignCheckpoint.digest,
    trustPolicy: fixture.trustPolicy,
    expectedTrustPolicyDigest: fixture.expectedTrustPolicyDigest,
    expectedSignerKeyId: fixture.first.anchor.value.signer.keyId,
    signer: fixture.signer,
  });
  const foreignDigest = computeSuiteAnchorPublicationDigest(foreign);
  assert.throws(() => verifyHistoricalSuiteAnchorPublicationChain([fixture.first, foreign], [
    fixture.selections[0],
    {...fixture.selections[0], publicationDigest: foreignDigest},
  ]));

  const rollback = await createSuiteAnchorPublication({
    version: '1',
    sequence: 3,
    expectedPreviousPublicationDigest: fixture.secondDigest,
    storeId: fixture.second.store.storeId,
    checkpoint: fixture.firstCheckpoint.checkpoint,
    expectedCheckpointDigest: fixture.firstCheckpoint.digest,
    trustPolicy: fixture.trustPolicy,
    expectedTrustPolicyDigest: fixture.expectedTrustPolicyDigest,
    expectedSignerKeyId: fixture.first.anchor.value.signer.keyId,
    signer: fixture.signer,
  });
  const rollbackDigest = computeSuiteAnchorPublicationDigest(rollback);
  assert.throws(() => verifyHistoricalSuiteAnchorPublicationChain(
    [fixture.first, fixture.second, rollback],
    [...fixture.selections, {...fixture.selections[0], publicationDigest: rollbackDigest}],
  ));
});

test('publication capability passes exact copied bytes and expected provider head without changing portable identity', async () => {
  const fixture = await custodyFixture();
  let observed;
  const result = await publishSuiteAnchorPublication({
    version: '1',
    publication: fixture.second,
    expectedPublicationDigest: fixture.secondDigest,
    expectedProviderHead: '0123456789abcdef0123456789abcdef01234567',
    expectedCheckpointDigest: fixture.secondCheckpoint.digest,
    trustPolicy: fixture.trustPolicy,
    expectedTrustPolicyDigest: fixture.expectedTrustPolicyDigest,
    expectedSequence: 2,
    expectedPreviousPublicationDigest: fixture.firstDigest,
    policyContext: 'external-selection',
    publisher: async (request) => {
      observed = request;
      request.publicationBytes.fill(0);
      return {
        version: '1',
        outcome: 'pending',
        publicationDigest: request.publicationDigest,
        providerKind: 'git-repository',
        providerScope: 'local-bare-repository',
        expectedProviderHead: request.expectedProviderHead,
        observedProviderHead: request.expectedProviderHead,
        publishedProviderHead: null,
        recovery: 'local-pending',
        remoteDurability: 'not-asserted',
        rollbackResistance: 'not-asserted',
      };
    },
  });
  assert.equal(observed.expectedProviderHead, '0123456789abcdef0123456789abcdef01234567');
  assert.equal(result.publicationDigest, fixture.secondDigest);
  assert.deepEqual(result.publication, fixture.second);
  assert.equal('providerReceipt' in result.publication, false);
});

test('provider failures and malformed receipts do not leak arbitrary diagnostics', async () => {
  const fixture = await custodyFixture();
  const secret = '/private/provider/token';
  for (const publisher of [
    async () => { throw new Error(secret); },
    async () => ({diagnostic: secret}),
    async () => ({
      version: '1',
      outcome: 'pending',
      publicationDigest: fixture.firstDigest,
      providerKind: 'generic-provider',
      providerScope: secret,
      expectedProviderHead: null,
      observedProviderHead: null,
      publishedProviderHead: null,
      recovery: 'none',
      remoteDurability: 'not-asserted',
      rollbackResistance: 'not-asserted',
    }),
  ]) {
    await assert.rejects(publishSuiteAnchorPublication({
      version: '1',
      publication: fixture.first,
      expectedPublicationDigest: fixture.firstDigest,
      expectedProviderHead: null,
      expectedCheckpointDigest: fixture.firstCheckpoint.digest,
      trustPolicy: fixture.trustPolicy,
      expectedTrustPolicyDigest: fixture.expectedTrustPolicyDigest,
      expectedSequence: 1,
      expectedPreviousPublicationDigest: null,
      policyContext: 'external-selection',
      publisher,
    }), (error) => {
      assert.equal(JSON.stringify(error).includes(secret), false);
      assert.equal(String(error.stack).includes(secret), false);
      return true;
    });
  }
});

test('generic provider receipts reject path-like tokens, malformed heads, and outcome/head inconsistencies', async () => {
  const fixture = await custodyFixture();
  const base = {
    version: '1',
    outcome: 'pending',
    publicationDigest: fixture.firstDigest,
    providerKind: 'generic-provider',
    providerScope: 'local-scope',
    expectedProviderHead: null,
    observedProviderHead: null,
    publishedProviderHead: null,
    recovery: 'none',
    remoteDurability: 'not-asserted',
    rollbackResistance: 'not-asserted',
  };
  assert.deepEqual(canonicalSuiteAnchorProviderReceipt(base), base);
  const mutations = [
    (value) => { value.providerKind = 'git/repository'; },
    (value) => { value.providerScope = '/private/custody'; },
    (value) => { value.recovery = 'failed\n/private/diagnostic'; },
    (value) => { value.observedProviderHead = '../secret'; },
    (value) => { value.expectedProviderHead = 'https://provider.invalid/head'; },
    (value) => { value.outcome = 'published'; value.observedProviderHead = 'head-a'; value.publishedProviderHead = 'head-b'; },
    (value) => { value.publishedProviderHead = 'unexpected-head'; },
  ];
  for (const mutate of mutations) {
    const value = clone(base);
    mutate(value);
    assert.throws(() => canonicalSuiteAnchorProviderReceipt(value), (error) => {
      assert.equal(error.code, 'suite-anchor-custody.provider-failed');
      assert.equal(JSON.stringify(error).includes('/private'), false);
      assert.equal(String(error.stack).includes('/private/custody'), false);
      return true;
    });
  }
});

test('portable records are path, URL, time, commit, credential, provider, and global-status free', async () => {
  const fixture = await custodyFixture();
  const serialized = JSON.stringify(fixture.second);
  for (const forbidden of ['path', 'url', 'time', 'commit', 'credential', 'provider', 'latest', 'current', 'approved', 'trusted']) {
    assert.equal(serialized.toLowerCase().includes(`"${forbidden}`), false);
  }
});

test('pure entry graphs do not acquire filesystem, child-process, network, or publication capabilities', async () => {
  const entryNames = ['index.mjs', 'contracts.mjs', 'verification.mjs'];
  const forbidden = ['node:fs', 'node:child_process', 'node:http', 'node:https', 'node:net', './publication.mjs'];
  for (const entryName of entryNames) {
    const source = await readFile(resolve(PACKAGE_ROOT, 'src', entryName), 'utf8');
    for (const specifier of forbidden) assert.equal(source.includes(specifier), false, `${entryName}: ${specifier}`);
  }
  const entries = await readdir(resolve(PACKAGE_ROOT, 'src'));
  assert.ok(entries.includes('publication.mjs'));
});
