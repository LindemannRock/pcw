/** @copyright Copyright (c) 2026 LindemannRock */
import {createPrivateKey, createPublicKey, generateKeyPairSync, sign} from 'node:crypto';

import {keyIdFromPublicKey, publicKeyRecordFromKey} from '@proof-carrying-workflows/authenticated-provenance/keys';
import {publishSuiteAnchorToGitHub} from '@proof-carrying-workflows/github-repository-custody-adapter/publication';
import {inspectGitHubRepositoryProtection} from '@proof-carrying-workflows/github-repository-custody-adapter/inspection';
import {canonicalize} from '@proof-carrying-workflows/kernel';
import {deleteMacosKeychainKey, importMacosKeychainKey} from '@proof-carrying-workflows/macos-keychain-signer-adapter/key-lifecycle';
import {createMacosKeychainSigner} from '@proof-carrying-workflows/macos-keychain-signer-adapter/signing';
import {computeSuiteAnchorPublicationDigest} from '@proof-carrying-workflows/suite-anchor-custody/contracts';
import {
  createSuiteAnchorPublication,
  publishSuiteAnchorPublication,
} from '@proof-carrying-workflows/suite-anchor-custody/publication';
import {verifySuiteAnchorPublicationChain} from '@proof-carrying-workflows/suite-anchor-custody/verification';
import {computeSuiteCheckpointTrustPolicyDigest} from '@proof-carrying-workflows/suite-checkpoint-anchor/contracts';
import {createStoreManifest} from '@proof-carrying-workflows/suite-store/contracts';
import {buildSuiteCheckpoint} from '@proof-carrying-workflows/suite-store/evaluation';

import {REMOTE_ANCHOR_CUSTODY_LIMITATIONS} from './index.mjs';

const OWNER = 'pcw-validation';
const REPOSITORY = 'suite-anchors';
const REPOSITORY_ID = '424242';
const BRANCH = 'pcw-suite-anchor';
const REF = `refs/heads/${BRANCH}`;

function response(value, status = 200) {
  return {code: 0, status, stdout: Buffer.from(`${JSON.stringify(value)}\n`), stderr: Buffer.alloc(0)};
}

function unavailable(status) {
  return {code: 1, status, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0)};
}

class InjectedKeychain {
  constructor() {
    this.keys = new Map();
  }

  async execute({inputBytes}) {
    const request = JSON.parse(inputBytes.toString('utf8'));
    const identity = `${request.service}\0${request.account}`;
    if (request.operation === 'import') {
      if (this.keys.has(identity)) return {code: 2, stdout: Buffer.alloc(0)};
      const privateKey = createPrivateKey({key: Buffer.from(request.privateKey, 'base64url'), format: 'der', type: 'pkcs8'});
      const publicKey = createPublicKey(privateKey);
      const keyId = keyIdFromPublicKey(publicKey);
      if (keyId !== request.expectedKeyId) return {code: 2, stdout: Buffer.alloc(0)};
      this.keys.set(identity, privateKey);
      return this.result('imported', keyId, publicKey, null);
    }
    const privateKey = this.keys.get(identity);
    if (privateKey === undefined || keyIdFromPublicKey(createPublicKey(privateKey)) !== request.expectedKeyId) {
      return {code: 2, stdout: Buffer.alloc(0)};
    }
    if (request.operation === 'sign') {
      return this.result('signed', request.expectedKeyId, createPublicKey(privateKey),
        sign(null, Buffer.from(request.message, 'base64url'), privateKey).toString('base64url'));
    }
    if (request.operation === 'delete') {
      this.keys.delete(identity);
      return this.result('deleted', request.expectedKeyId, null, null);
    }
    return {code: 2, stdout: Buffer.alloc(0)};
  }

  result(outcome, keyId, publicKey, signature) {
    return {
      code: 0,
      stdout: Buffer.from(`${JSON.stringify({
        version: '1',
        format: 'proof-carrying-workflows.macos-keychain-helper-response',
        outcome,
        keyId,
        publicKey: publicKey === null
          ? null
          : publicKey.export({format: 'der', type: 'spki'}).toString('base64url'),
        signature,
      })}\n`),
    };
  }
}

class InjectedGitHub {
  constructor() {
    this.next = 1;
    this.ref = null;
    this.blobs = new Map();
    this.trees = new Map();
    this.commits = new Map();
  }

  sha() {
    return String(this.next++).padStart(40, '0');
  }

  async execute({argumentsList, stdin}) {
    const method = argumentsList[4];
    const path = argumentsList[5];
    const body = stdin.length === 0 ? null : JSON.parse(stdin.toString('utf8'));
    const base = `repos/${OWNER}/${REPOSITORY}`;
    if (method === 'GET' && path === base) {
      return response({id: Number(REPOSITORY_ID), full_name: `${OWNER}/${REPOSITORY}`, private: true, visibility: 'private'});
    }
    if (method === 'GET' && path === `${base}/git/ref/heads/${BRANCH}`) {
      return this.ref === null ? unavailable(404) : response({ref: REF, object: {type: 'commit', sha: this.ref}});
    }
    if (method === 'POST' && path === `${base}/git/blobs`) {
      const sha = this.sha();
      this.blobs.set(sha, Buffer.from(body.content, 'base64'));
      return response({sha}, 201);
    }
    if (method === 'POST' && path === `${base}/git/trees`) {
      const entries = new Map();
      for (const entry of body.tree) entries.set(entry.path, {mode: entry.mode, type: entry.type, sha: entry.sha});
      const sha = this.sha();
      this.trees.set(sha, entries);
      return response({sha}, 201);
    }
    if (method === 'POST' && path === `${base}/git/commits`) {
      const sha = this.sha();
      this.commits.set(sha, {tree: body.tree, parents: [...body.parents]});
      return response({sha}, 201);
    }
    if (method === 'GET' && path.startsWith(`${base}/git/commits/`)) {
      const sha = path.slice(`${base}/git/commits/`.length);
      const commit = this.commits.get(sha);
      return commit === undefined ? unavailable(404) : response({
        sha, tree: {sha: commit.tree}, parents: commit.parents.map((parent) => ({sha: parent})),
      });
    }
    if (method === 'GET' && path.startsWith(`${base}/git/trees/`)) {
      const sha = path.slice(`${base}/git/trees/`.length).split('?')[0];
      const tree = this.trees.get(sha);
      return tree === undefined ? unavailable(404) : response({
        sha, truncated: false, tree: [...tree].map(([entryPath, entry]) => ({path: entryPath, ...entry})),
      });
    }
    if (method === 'GET' && path.startsWith(`${base}/git/blobs/`)) {
      const sha = path.slice(`${base}/git/blobs/`.length);
      const bytes = this.blobs.get(sha);
      return bytes === undefined ? unavailable(404) : response({sha, encoding: 'base64', content: bytes.toString('base64')});
    }
    if (method === 'POST' && path === `${base}/git/refs` && this.ref === null) {
      this.ref = body.sha;
      return response({ref: REF, object: {type: 'commit', sha: this.ref}}, 201);
    }
    if (method === 'GET' && path === `${base}/branches/${BRANCH}/protection`) return unavailable(403);
    return unavailable(404);
  }

  clear() {
    this.ref = null;
    this.blobs.clear();
    this.trees.clear();
    this.commits.clear();
  }
}

export async function runInjectedRemoteAnchorCustodyScenario(request) {
  const keychain = new InjectedKeychain();
  const provider = new InjectedGitHub();
  const keys = generateKeyPairSync('ed25519');
  const helper = {helperExecutable: request.helperExecutable, expectedHelperDigest: request.expectedHelperDigest};
  const reference = await importMacosKeychainKey({
    version: '1', ...helper, service: 'pcw.validation', account: 'suite-anchor', privateKey: keys.privateKey,
  }, {executeHelper: (call) => keychain.execute(call)});
  const trustPolicy = {
    version: '1',
    format: 'proof-carrying-workflows.suite-checkpoint-anchor-trust-policy',
    id: 'remote-anchor-custody-validation',
    generation: 1,
    keys: [{
      keyId: reference.keyId,
      algorithm: 'ed25519',
      publicKey: reference.publicKey,
      roles: ['suite-store-checkpoint-anchor'],
      status: 'active',
    }],
  };
  const expectedTrustPolicyDigest = computeSuiteCheckpointTrustPolicyDigest(trustPolicy);
  const builtCheckpoint = buildSuiteCheckpoint({
    manifest: createStoreManifest('remote-anchor-custody-validation'),
    eventCount: 0,
    ledgerHeadDigest: null,
    targetHeads: new Map(),
    claimHeads: new Map(),
    runHeads: new Map(),
  });
  const publication = await createSuiteAnchorPublication({
    version: '1', sequence: 1, expectedPreviousPublicationDigest: null,
    storeId: 'remote-anchor-custody-validation', checkpoint: builtCheckpoint.checkpoint,
    expectedCheckpointDigest: builtCheckpoint.digest, trustPolicy, expectedTrustPolicyDigest,
    expectedSignerKeyId: reference.keyId,
    signer: createMacosKeychainSigner({version: '1', ...helper, reference}, {
      executeHelper: (call) => keychain.execute(call),
    }),
  });
  const publicationDigest = computeSuiteAnchorPublicationDigest(publication);
  const published = await publishSuiteAnchorPublication({
    version: '1', publication, expectedPublicationDigest: publicationDigest,
    expectedProviderHead: null, expectedCheckpointDigest: builtCheckpoint.digest,
    trustPolicy, expectedTrustPolicyDigest, expectedSequence: 1,
    expectedPreviousPublicationDigest: null, policyContext: 'external-selection',
    publisher: ({publication: value, publicationDigest: digest, expectedProviderHead}) =>
      publishSuiteAnchorToGitHub({
        version: '1', ghExecutable: request.ghExecutable, owner: OWNER, repository: REPOSITORY,
        expectedRepositoryId: REPOSITORY_ID, publication: value, expectedPublicationDigest: digest,
        expectedProviderHead, expectedCheckpointDigest: builtCheckpoint.digest,
        trustPolicy, expectedTrustPolicyDigest, expectedSequence: 1,
        expectedPreviousPublicationDigest: null, policyContext: 'external-selection',
      }, {executeGh: (call) => provider.execute(call)}),
  });
  const protection = await inspectGitHubRepositoryProtection({
    version: '1', ghExecutable: request.ghExecutable, owner: OWNER,
    repository: REPOSITORY, expectedRepositoryId: REPOSITORY_ID,
  }, {executeGh: (call) => provider.execute(call)});
  await deleteMacosKeychainKey({version: '1', ...helper, reference}, {
    executeHelper: (call) => keychain.execute(call),
  });
  provider.clear();
  const offline = verifySuiteAnchorPublicationChain([publication], {
    expectedHeadPublicationDigest: publicationDigest,
    policySelections: [{publicationDigest, trustPolicy, expectedTrustPolicyDigest, policyContext: 'external-selection'}],
  });
  return canonicalize({
    version: '1',
    scenario: 'remote-anchor-custody-injected',
    publicationDigest,
    publishedProviderHead: published.providerReceipt.publishedProviderHead,
    expectedHeadMatched: offline.headMatched,
    fullPolicyRetained: publication.trustPolicy.digest === expectedTrustPolicyDigest,
    keyDeletedBeforeOfflineVerification: keychain.keys.size === 0,
    providerDeletedBeforeOfflineVerification: provider.commits.size === 0,
    ...REMOTE_ANCHOR_CUSTODY_LIMITATIONS,
    protectionState: protection.state,
  });
}
