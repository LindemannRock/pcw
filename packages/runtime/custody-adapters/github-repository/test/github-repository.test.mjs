import assert from 'node:assert/strict';
import {access, readFile, realpath} from 'node:fs/promises';
import {delimiter, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {generateKeyPairSync, sign} from 'node:crypto';

import {keyIdFromPublicKey, publicKeyRecordFromKey} from '@proof-carrying-workflows/authenticated-provenance/keys';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {createSuiteAnchorPublication} from '@proof-carrying-workflows/suite-anchor-custody/publication';
import {computeSuiteAnchorPublicationDigest} from '@proof-carrying-workflows/suite-anchor-custody/contracts';
import {computeSuiteCheckpointTrustPolicyDigest} from '@proof-carrying-workflows/suite-checkpoint-anchor/contracts';
import {computeSuitePublicCheckpointTrustPolicyDigest} from '@proof-carrying-workflows/suite-checkpoint-anchor/public-contracts-v2';
import {createSuitePublicAnchorPublication} from '@proof-carrying-workflows/suite-anchor-custody/public-publication-v2';
import {computeSuitePublicAnchorPublicationDigest} from '@proof-carrying-workflows/suite-anchor-custody/public-contracts-v2';
import {createStoreManifest} from '@proof-carrying-workflows/suite-store/contracts';
import {buildSuiteCheckpoint} from '@proof-carrying-workflows/suite-store/evaluation';

import {
  inspectGitHubPublicRepositoryProtection,
  inspectGitHubRepositoryProtection,
} from '../src/inspection.mjs';
import {publishSuiteAnchorToGitHub} from '../src/publication.mjs';

const OWNER = 'pcw-owner';
const REPOSITORY = 'suite-custody';
const REPOSITORY_ID = '424242';
const BRANCH = 'pcw-suite-anchor';
const REF = `refs/heads/${BRANCH}`;

function objectSha(index) {
  return index.toString(16).padStart(40, '0');
}

async function findExecutable(name) {
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    if (directory.length === 0) continue;
    const candidate = resolve(directory, name);
    try {
      await access(candidate);
      const canonical = await realpath(candidate);
      if (canonical === candidate) return canonical;
    } catch {}
  }
  for (const candidate of [`/usr/bin/${name}`, `/bin/${name}`]) {
    try {
      const canonical = await realpath(candidate);
      if (canonical === candidate) return canonical;
    } catch {}
  }
  throw new Error(`${name} unavailable`);
}

class FakeGitHub {
  constructor() {
    this.next = 1;
    this.ref = null;
    this.blobs = new Map();
    this.trees = new Map();
    this.commits = new Map();
    this.calls = [];
    this.protectionStatus = 200;
    this.protectionBody = {
      allow_force_pushes: {enabled: false},
      allow_deletions: {enabled: false},
      required_linear_history: {enabled: true},
    };
    this.loseNextRefResponse = false;
    this.tamperPolicyAfterRef = false;
    this.private = true;
    this.visibility = 'private';
    this.emptyRefStatus = 404;
  }

  response(value, status = 200) {
    return {
      code: 0,
      status,
      stdout: Buffer.from(`${JSON.stringify(value)}\n`),
      stderr: Buffer.alloc(0),
    };
  }

  failure(status) {
    return {code: 1, status, stdout: Buffer.alloc(0), stderr: Buffer.from(`/secret/provider-error HTTP ${status}`)};
  }

  sha() {
    const value = objectSha(this.next);
    this.next += 1;
    return value;
  }

  async execute({argumentsList, stdin, environment}) {
    assert.deepEqual(argumentsList.slice(0, 5), ['api', '--hostname', 'github.com', '--method', argumentsList[4]]);
    assert.equal('SHELL' in environment, false);
    for (const name of [
      'GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN',
      'GH_HOST', 'GH_REPO', 'GIT_DIR', 'GIT_WORK_TREE', 'AWS_SECRET_ACCESS_KEY',
      'CI_JOB_TOKEN', 'NPM_TOKEN', 'PASSWORD', 'SECRET', 'TOKEN',
    ]) assert.equal(name in environment, false, name);
    const method = argumentsList[4];
    const path = argumentsList[5];
    const body = stdin.byteLength === 0 ? null : JSON.parse(stdin.toString('utf8'));
    if (body === null) assert.equal(argumentsList.includes('--input'), false);
    else assert.deepEqual(argumentsList.slice(-2), ['--input', '-']);
    this.calls.push({method, path, body, stdin: Buffer.from(stdin)});
    const base = `repos/${OWNER}/${REPOSITORY}`;
    if (method === 'GET' && path === base) {
      return this.response({
        id: Number(REPOSITORY_ID),
        full_name: `${OWNER}/${REPOSITORY}`,
        private: this.private,
        visibility: this.visibility,
      });
    }
    if (method === 'GET' && path === `${base}/git/ref/heads/${BRANCH}`) {
      return this.ref === null
        ? this.failure(this.emptyRefStatus)
        : this.response({ref: REF, object: {type: 'commit', sha: this.ref}});
    }
    if (method === 'GET' && path.startsWith(`${base}/git/commits/`)) {
      const sha = path.slice(`${base}/git/commits/`.length);
      const commit = this.commits.get(sha);
      return commit === undefined
        ? this.failure(404)
        : this.response({sha, tree: {sha: commit.tree}, parents: commit.parents.map((parent) => ({sha: parent}))});
    }
    if (method === 'GET' && path.startsWith(`${base}/git/trees/`)) {
      const sha = path.slice(`${base}/git/trees/`.length).split('?')[0];
      const tree = this.trees.get(sha);
      return tree === undefined
        ? this.failure(404)
        : this.response({
          sha,
          truncated: false,
          tree: [...tree.entries()].map(([entryPath, entry]) => ({path: entryPath, ...entry})),
        });
    }
    if (method === 'GET' && path.startsWith(`${base}/git/blobs/`)) {
      const sha = path.slice(`${base}/git/blobs/`.length);
      const bytes = this.blobs.get(sha);
      return bytes === undefined
        ? this.failure(404)
        : this.response({sha, encoding: 'base64', content: bytes.toString('base64')});
    }
    if (method === 'POST' && path === `${base}/git/blobs`) {
      assert.deepEqual(Object.keys(body).sort(), ['content', 'encoding']);
      assert.equal(body.encoding, 'base64');
      const sha = this.sha();
      this.blobs.set(sha, Buffer.from(body.content, 'base64'));
      return this.response({sha}, 201);
    }
    if (method === 'POST' && path === `${base}/git/trees`) {
      assert.ok(Array.isArray(body.tree));
      const entries = body.base_tree === undefined
        ? new Map()
        : new Map(this.trees.get(this.commits.get(this.ref)?.tree ?? body.base_tree) ?? this.trees.get(body.base_tree));
      for (const entry of body.tree) {
        assert.deepEqual(Object.keys(entry).sort(), ['mode', 'path', 'sha', 'type']);
        assert.equal(entry.mode, '100644');
        assert.equal(entry.type, 'blob');
        entries.set(entry.path, {mode: entry.mode, type: entry.type, sha: entry.sha});
      }
      const sha = this.sha();
      this.trees.set(sha, entries);
      return this.response({sha}, 201);
    }
    if (method === 'POST' && path === `${base}/git/commits`) {
      assert.ok(Array.isArray(body.parents) && body.parents.length <= 1);
      const sha = this.sha();
      this.commits.set(sha, {tree: body.tree, parents: [...body.parents]});
      return this.response({sha}, 201);
    }
    if (method === 'POST' && path === `${base}/git/refs`) {
      assert.deepEqual(body, {ref: REF, sha: body.sha});
      if (this.ref !== null) return this.failure(422);
      this.ref = body.sha;
      this.tamperPolicyBlob();
      if (this.loseNextRefResponse) {
        this.loseNextRefResponse = false;
        return this.failure(0);
      }
      return this.response({ref: REF, object: {type: 'commit', sha: this.ref}}, 201);
    }
    if (method === 'PATCH' && path === `${base}/git/refs/heads/${BRANCH}`) {
      assert.deepEqual(Object.keys(body).sort(), ['force', 'sha']);
      assert.equal(body.force, false);
      const commit = this.commits.get(body.sha);
      if (commit === undefined || commit.parents.length !== 1 || commit.parents[0] !== this.ref) {
        return this.failure(422);
      }
      this.ref = body.sha;
      this.tamperPolicyBlob();
      if (this.loseNextRefResponse) {
        this.loseNextRefResponse = false;
        return this.failure(0);
      }
      return this.response({ref: REF, object: {type: 'commit', sha: this.ref}});
    }
    if (method === 'GET' && path === `${base}/branches/${BRANCH}/protection`) {
      if (this.protectionStatus === 200) return this.response(this.protectionBody);
      return this.failure(this.protectionStatus);
    }
    return this.failure(404);
  }

  advanceForeign() {
    const parent = this.ref;
    const parentCommit = this.commits.get(parent);
    const sha = this.sha();
    this.commits.set(sha, {tree: parentCommit.tree, parents: [parent]});
    this.ref = sha;
    return sha;
  }

  tamperPolicyBlob() {
    if (!this.tamperPolicyAfterRef) return;
    this.tamperPolicyAfterRef = false;
    const tree = this.trees.get(this.commits.get(this.ref).tree);
    const policyEntry = [...tree.entries()].find(([path]) => path.startsWith('policies/'))?.[1];
    if (policyEntry !== undefined) this.blobs.set(policyEntry.sha, Buffer.from('{"substituted":true}\n'));
  }
}

async function fixture() {
  const ghExecutable = await findExecutable('true');
  const keys = generateKeyPairSync('ed25519');
  const trustPolicy = {
    version: '1',
    format: 'proof-carrying-workflows.suite-checkpoint-anchor-trust-policy',
    id: 'github-custody-test-policy',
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
  const checkpoint = buildSuiteCheckpoint({
    manifest: createStoreManifest('github-custody-suite'),
    eventCount: 0,
    ledgerHeadDigest: null,
    targetHeads: new Map(),
    claimHeads: new Map(),
    runHeads: new Map(),
  });
  const signer = async (preimage) => sign(null, preimage, keys.privateKey);
  const first = await createSuiteAnchorPublication({
    version: '1', sequence: 1, expectedPreviousPublicationDigest: null,
    storeId: 'github-custody-suite', checkpoint: checkpoint.checkpoint,
    expectedCheckpointDigest: checkpoint.digest, trustPolicy, expectedTrustPolicyDigest,
    expectedSignerKeyId: keyIdFromPublicKey(keys.publicKey), signer,
  });
  const firstDigest = computeSuiteAnchorPublicationDigest(first);
  const second = await createSuiteAnchorPublication({
    version: '1', sequence: 2, expectedPreviousPublicationDigest: firstDigest,
    storeId: 'github-custody-suite', checkpoint: checkpoint.checkpoint,
    expectedCheckpointDigest: checkpoint.digest, trustPolicy, expectedTrustPolicyDigest,
    expectedSignerKeyId: keyIdFromPublicKey(keys.publicKey), signer,
  });
  return {
    ghExecutable, trustPolicy, expectedTrustPolicyDigest, checkpoint,
    first, firstDigest, second, secondDigest: computeSuiteAnchorPublicationDigest(second),
  };
}

function request(state, publication, digest, expectedProviderHead) {
  return {
    version: '1',
    ghExecutable: state.ghExecutable,
    owner: OWNER,
    repository: REPOSITORY,
    expectedRepositoryId: REPOSITORY_ID,
    publication,
    expectedPublicationDigest: digest,
    expectedProviderHead,
    expectedCheckpointDigest: state.checkpoint.digest,
    trustPolicy: state.trustPolicy,
    expectedTrustPolicyDigest: state.expectedTrustPolicyDigest,
    expectedSequence: publication.sequence,
    expectedPreviousPublicationDigest: publication.previousPublicationDigest,
    policyContext: 'external-selection',
  };
}

function capabilities(provider) {
  return {executeGh: (call) => provider.execute(call)};
}

test('publishes genesis and successor through Git data APIs and re-reads exact publication, head, and full policy bytes', async () => {
  const state = await fixture();
  const provider = new FakeGitHub();
  provider.emptyRefStatus = 409;
  const first = await publishSuiteAnchorToGitHub(
    request(state, state.first, state.firstDigest, null), capabilities(provider),
  );
  assert.equal(first.outcome, 'published');
  assert.equal(first.providerKind, 'github-repository');
  assert.equal(first.providerScope, 'github-private-repository');
  assert.equal(first.remoteDurability, 'not-asserted');
  const firstHead = first.publishedProviderHead;
  const second = await publishSuiteAnchorToGitHub(
    request(state, state.second, state.secondDigest, firstHead), capabilities(provider),
  );
  assert.equal(second.outcome, 'published');
  assert.notEqual(second.publishedProviderHead, firstHead);
  const tree = provider.trees.get(provider.commits.get(provider.ref).tree);
  const policyPath = `policies/${state.expectedTrustPolicyDigest.slice('sha256:'.length)}.json`;
  const policyBytes = provider.blobs.get(tree.get(policyPath).sha);
  assert.equal(policyBytes.toString('utf8'), `${stableStringify(state.trustPolicy)}\n`);
  assert.ok(tree.has('publication-head.json'));
  assert.ok(tree.has(`publications/0000000000000002-${state.secondDigest.slice('sha256:'.length)}.json`));
  assert.equal(provider.calls.some((call) => call.path.includes('/contents/')), false);
  assert.equal(provider.calls.some((call) => call.body?.force === true), false);
  assert.equal(provider.calls.some((call) => Array.isArray(call.body?.parents) && call.body.parents.length > 1), false);
});

test('empty-repository 409 is null genesis only and cannot satisfy a successor expected head', async () => {
  const state = await fixture();
  const provider = new FakeGitHub();
  provider.emptyRefStatus = 409;
  const expectedHead = objectSha(999);
  const result = await publishSuiteAnchorToGitHub(
    request(state, state.second, state.secondDigest, expectedHead), capabilities(provider),
  );
  assert.equal(result.outcome, 'diverged');
  assert.equal(result.expectedProviderHead, expectedHead);
  assert.equal(result.observedProviderHead, null);
  assert.equal(provider.calls.some(({method}) => method === 'POST' || method === 'PATCH'), false);
});

test('uninitialized object storage rejects genesis without fallback or ref mutation', async () => {
  const state = await fixture();
  const provider = new FakeGitHub();
  provider.emptyRefStatus = 409;
  const original = provider.execute.bind(provider);
  provider.execute = async (call) => {
    if (call.argumentsList[4] === 'POST' && call.argumentsList[5].endsWith('/git/blobs')) {
      provider.calls.push({method: 'POST', path: call.argumentsList[5], body: null, stdin: Buffer.from(call.stdin)});
      return provider.failure(409);
    }
    return original(call);
  };
  const result = await publishSuiteAnchorToGitHub(
    request(state, state.first, state.firstDigest, null), capabilities(provider),
  );
  assert.equal(result.outcome, 'unavailable');
  assert.equal(provider.ref, null);
  assert.equal(provider.calls.some(({path}) => path.includes('/contents/')), false);
  assert.equal(provider.calls.some(({path}) => path.endsWith('/git/refs')), false);
});

test('a lost ref-update response is recovered by exact ref, parent, tree, blob, and policy re-read', async () => {
  const state = await fixture();
  const provider = new FakeGitHub();
  provider.loseNextRefResponse = true;
  const result = await publishSuiteAnchorToGitHub(
    request(state, state.first, state.firstDigest, null), capabilities(provider),
  );
  assert.equal(result.outcome, 'published');
  assert.equal(result.recovery, 'lost-response-confirmed');
  assert.equal(JSON.stringify(result).includes('/secret'), false);
  const again = await publishSuiteAnchorToGitHub(
    request(state, state.first, state.firstDigest, null), capabilities(provider),
  );
  assert.equal(again.outcome, 'published');
  assert.equal(again.recovery, 'lost-response-confirmed');
  assert.equal(again.publishedProviderHead, result.publishedProviderHead);
});

test('remote movement diverges before Git object writes and never merges or forces', async () => {
  const state = await fixture();
  const provider = new FakeGitHub();
  const first = await publishSuiteAnchorToGitHub(
    request(state, state.first, state.firstDigest, null), capabilities(provider),
  );
  const foreign = provider.advanceForeign();
  const before = provider.calls.length;
  const result = await publishSuiteAnchorToGitHub(
    request(state, state.second, state.secondDigest, first.publishedProviderHead), capabilities(provider),
  );
  assert.equal(result.outcome, 'diverged');
  assert.equal(result.observedProviderHead, foreign);
  assert.equal(provider.calls.slice(before).some((call) => call.method === 'POST' || call.method === 'PATCH'), false);
});

test('repository identity or private-state substitution rejects before publication mutation', async () => {
  const state = await fixture();
  for (const mutation of [
    (provider) => { provider.private = false; provider.visibility = 'public'; },
    (provider) => { provider.visibility = 'internal'; },
  ]) {
    const provider = new FakeGitHub();
    mutation(provider);
    await assert.rejects(
      publishSuiteAnchorToGitHub(
        request(state, state.first, state.firstDigest, null), capabilities(provider),
      ),
      {code: 'github-custody.repository-mismatch'},
    );
    assert.equal(provider.calls.some((call) => call.method === 'POST' || call.method === 'PATCH'), false);
  }
  const wrongIdProvider = new FakeGitHub();
  const wrongIdRequest = request(state, state.first, state.firstDigest, null);
  wrongIdRequest.expectedRepositoryId = '999999';
  await assert.rejects(
    publishSuiteAnchorToGitHub(wrongIdRequest, capabilities(wrongIdProvider)),
    {code: 'github-custody.repository-mismatch'},
  );
  assert.equal(wrongIdProvider.calls.some((call) => call.method === 'POST' || call.method === 'PATCH'), false);
});

test('post-update policy-byte substitution fails exact re-read and cannot produce a published receipt', async () => {
  const state = await fixture();
  const provider = new FakeGitHub();
  provider.tamperPolicyAfterRef = true;
  const result = await publishSuiteAnchorToGitHub(
    request(state, state.first, state.firstDigest, null), capabilities(provider),
  );
  assert.equal(result.outcome, 'diverged');
  assert.equal(result.publishedProviderHead, null);
});

test('branch protection requires exact non-force, non-delete, linear-history settings', async () => {
  const state = await fixture();
  const provider = new FakeGitHub();
  const published = await publishSuiteAnchorToGitHub(
    request(state, state.first, state.firstDigest, null), capabilities(provider),
  );
  assert.equal('protection' in published, false);
  const inspectionRequest = {
    version: '1', ghExecutable: state.ghExecutable, owner: OWNER, repository: REPOSITORY,
    expectedRepositoryId: Number(REPOSITORY_ID),
  };
  for (const [status, body, expected] of [
    [200, {
      allow_force_pushes: {enabled: false},
      allow_deletions: {enabled: false},
      required_linear_history: {enabled: true},
    }, 'protected'],
    [200, {
      allow_force_pushes: {enabled: true},
      allow_deletions: {enabled: false},
      required_linear_history: {enabled: true},
    }, 'unprotected'],
    [200, {
      allow_force_pushes: {enabled: false},
      allow_deletions: {enabled: true},
      required_linear_history: {enabled: true},
    }, 'unprotected'],
    [200, {
      allow_force_pushes: {enabled: false},
      allow_deletions: {enabled: false},
      required_linear_history: {enabled: false},
    }, 'unprotected'],
    [200, {
      allow_force_pushes: {enabled: false},
      allow_deletions: {enabled: false},
    }, 'unavailable'],
    [200, {
      allow_force_pushes: {enabled: false, inherited: false},
      allow_deletions: {enabled: false},
      required_linear_history: {enabled: true},
    }, 'unavailable'],
    [200, {
      allow_force_pushes: {enabled: 0},
      allow_deletions: {enabled: false},
      required_linear_history: {enabled: true},
    }, 'unavailable'],
    [404, {}, 'unprotected'],
    [403, {}, 'unavailable'],
  ]) {
    provider.protectionStatus = status;
    provider.protectionBody = body;
    const result = await inspectGitHubRepositoryProtection(inspectionRequest, capabilities(provider));
    assert.deepEqual(result, {
      version: '1', providerKind: 'github-repository', providerScope: 'github-private-repository',
      repositoryId: REPOSITORY_ID, branch: BRANCH, state: expected,
    });
  }
});

test('poisoned process credentials and GitHub routing never enter the gh execution environment', async () => {
  const state = await fixture();
  const provider = new FakeGitHub();
  const poison = {
    GH_TOKEN: 'secret',
    GITHUB_TOKEN: 'secret',
    GH_ENTERPRISE_TOKEN: 'secret',
    GITHUB_ENTERPRISE_TOKEN: 'secret',
    GH_HOST: 'evil.example',
    GH_REPO: 'evil/repository',
    GIT_DIR: '/secret/git-dir',
    GIT_WORK_TREE: '/secret/work-tree',
    AWS_SECRET_ACCESS_KEY: 'secret',
    CI_JOB_TOKEN: 'secret',
    NPM_TOKEN: 'secret',
    PASSWORD: 'secret',
    SECRET: 'secret',
    TOKEN: 'secret',
  };
  const previous = new Map(Object.keys(poison).map((name) => [name, process.env[name]]));
  try {
    Object.assign(process.env, poison);
    const result = await publishSuiteAnchorToGitHub(
      request(state, state.first, state.firstDigest, null), capabilities(provider),
    );
    assert.equal(result.outcome, 'published');
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('all GitHub API request bodies use stdin and receipts never contain provider diagnostics', async () => {
  const state = await fixture();
  const provider = new FakeGitHub();
  await publishSuiteAnchorToGitHub(
    request(state, state.first, state.firstDigest, null), capabilities(provider),
  );
  for (const call of provider.calls) {
    if (call.body === null) assert.equal(call.stdin.byteLength, 0);
    else assert.equal(call.stdin.toString('utf8'), `${stableStringify(call.body)}\n`);
  }
});

test('public repository adapter publishes only exact v2 compact artifacts and refuses private substitution', async () => {
  const state = await fixture();
  const keys = generateKeyPairSync('ed25519');
  const keyId = keyIdFromPublicKey(keys.publicKey);
  const notAfter = '2026-09-01T00:00:00Z';
  const trustPolicy = {
    version: '2',
    format: 'proof-carrying-workflows.suite-public-checkpoint-anchor-trust-policy',
    id: 'github-public-pilot-policy',
    generation: 1,
    keys: [{
      keyId,
      algorithm: 'ed25519',
      publicKey: publicKeyRecordFromKey(keys.publicKey),
      roles: ['suite-store-public-checkpoint-anchor'],
      status: 'active',
      purpose: 'non-production-pilot',
      notAfter,
    }],
  };
  const expectedTrustPolicyDigest = computeSuitePublicCheckpointTrustPolicyDigest(trustPolicy);
  const targetId = 'public-plugin-target';
  const checkpoint = buildSuiteCheckpoint({
    manifest: createStoreManifest('private-github-store'),
    eventCount: 3,
    ledgerHeadDigest: `sha256:${'a'.repeat(64)}`,
    targetHeads: new Map([[targetId, {
      targetId,
      snapshot: 'private-snapshot',
      transitionDigest: `sha256:${'b'.repeat(64)}`,
    }]]),
    claimHeads: new Map([[`${targetId}\u0000audit\u0000current`, {
      targetId, workflowId: 'audit', claimId: 'current', claimDigest: `sha256:${'c'.repeat(64)}`,
    }]]),
    runHeads: new Map([[`${targetId}\u0000private-run`, {
      targetId, runId: 'private-run', runDigest: `sha256:${'d'.repeat(64)}`,
    }]]),
  });
  const publication = await createSuitePublicAnchorPublication({
    version: '2', sequence: 1, expectedPreviousPublicationDigest: null,
    storeId: 'private-github-store', checkpoint: checkpoint.checkpoint,
    expectedCheckpointDigest: checkpoint.digest, trustPolicy, expectedTrustPolicyDigest,
    expectedSignerKeyId: keyId, expectedKeyPurpose: 'non-production-pilot',
    expectedKeyNotAfter: notAfter, evaluationTime: '2026-08-15T00:00:00Z',
    signer: async (preimage) => sign(null, preimage, keys.privateKey),
  });
  const publicationDigest = computeSuitePublicAnchorPublicationDigest(publication);
  const publicRequest = {
    version: '2', ghExecutable: state.ghExecutable, owner: OWNER, repository: REPOSITORY,
    expectedRepositoryId: REPOSITORY_ID, publication,
    expectedPublicationDigest: publicationDigest, expectedProviderHead: null,
    expectedStoreCommitment: publication.storeCommitment,
    expectedCheckpointCommitment: publication.checkpointCommitment,
    storeId: 'private-github-store', checkpoint: checkpoint.checkpoint,
    expectedCheckpointDigest: checkpoint.digest, trustPolicy, expectedTrustPolicyDigest,
    expectedKeyPurpose: 'non-production-pilot', expectedKeyNotAfter: notAfter,
    evaluationTime: '2026-08-15T00:00:00Z', expectedSequence: 1,
    expectedPreviousPublicationDigest: null, policyContext: 'external-selection',
  };

  const privateProvider = new FakeGitHub();
  await assert.rejects(
    publishSuiteAnchorToGitHub(publicRequest, capabilities(privateProvider)),
    {code: 'github-custody.repository-mismatch'},
  );
  assert.equal(privateProvider.calls.some(({method}) => method === 'POST' || method === 'PATCH'), false);

  const provider = new FakeGitHub();
  provider.private = false;
  provider.visibility = 'public';
  const result = await publishSuiteAnchorToGitHub(publicRequest, capabilities(provider));
  assert.equal(result.outcome, 'published');
  assert.equal(result.version, '2');
  assert.equal(result.providerScope, 'github-public-repository');
  const tree = provider.trees.get(provider.commits.get(provider.ref).tree);
  const publicationPath = `publications/0000000000000001-${publicationDigest.slice('sha256:'.length)}.json`;
  const publicationBytes = provider.blobs.get(tree.get(publicationPath).sha);
  const policyPath = `policies/${expectedTrustPolicyDigest.slice('sha256:'.length)}.json`;
  const policyBytes = provider.blobs.get(tree.get(policyPath).sha);
  const headBytes = provider.blobs.get(tree.get('publication-head.json').sha);
  assert.equal(publicationBytes.toString('utf8'), `${stableStringify(publication)}\n`);
  assert.equal(policyBytes.toString('utf8'), `${stableStringify(trustPolicy)}\n`);
  assert.equal(JSON.parse(headBytes).version, '2');
  for (const hidden of [
    'private-github-store', 'private-snapshot', 'private-run', 'public-plugin-target',
    'workflowId', 'claimId', 'runId', 'eventCount', 'headDigest',
  ]) assert.equal(publicationBytes.toString('utf8').includes(hidden), false, hidden);

  const protection = await inspectGitHubPublicRepositoryProtection({
    version: '2', ghExecutable: state.ghExecutable, owner: OWNER,
    repository: REPOSITORY, expectedRepositoryId: REPOSITORY_ID,
  }, capabilities(provider));
  assert.deepEqual(protection, {
    version: '2', providerKind: 'github-repository', providerScope: 'github-public-repository',
    repositoryId: REPOSITORY_ID, branch: BRANCH, state: 'protected',
  });
});

test('default and contract entries have no filesystem, process, network, or credential capability', async () => {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  for (const name of ['index.mjs', 'contracts.mjs']) {
    const source = await readFile(join(root, 'src', name), 'utf8');
    for (const forbidden of [
      'node:fs', 'node:child_process', 'node:http', 'node:https', 'node:net',
      './api.mjs', './inspection.mjs', './publication.mjs',
    ]) assert.equal(source.includes(forbidden), false);
  }
});
