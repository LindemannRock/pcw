/** @copyright Copyright (c) 2026 LindemannRock */
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {
  canonicalSuiteAnchorPublication,
  computeSuiteAnchorPublicationDigest,
} from '@proof-carrying-workflows/suite-anchor-custody/contracts';
import {verifySuiteAnchorPublication} from '@proof-carrying-workflows/suite-anchor-custody/verification';
import {
  canonicalSuitePublicAnchorPublication,
  computeSuitePublicAnchorPublicationDigest,
} from '@proof-carrying-workflows/suite-anchor-custody/public-contracts-v2';
import {verifySuitePublicAnchorPublication} from '@proof-carrying-workflows/suite-anchor-custody/public-verification-v2';
import {
  canonicalSuiteCheckpointTrustPolicy,
  computeSuiteCheckpointTrustPolicyDigest,
} from '@proof-carrying-workflows/suite-checkpoint-anchor/contracts';
import {
  canonicalSuitePublicCheckpointTrustPolicy,
  computeSuitePublicCheckpointTrustPolicyDigest,
} from '@proof-carrying-workflows/suite-checkpoint-anchor/public-contracts-v2';

import {
  callGitHubApi,
  canonicalGhExecutable,
  createGitHubApiContext,
} from './api.mjs';
import {
  canonicalGitHubPublicRepositoryPublicationReceipt,
  canonicalGitHubRepositoryPublicationReceipt,
} from './contracts.mjs';
import {
  BRANCH,
  DIGEST_PATTERN,
  HEAD_PATTERN,
  OWNER_PATTERN,
  PROVIDER_KIND,
  PROVIDER_SCOPE,
  PUBLIC_PROVIDER_SCOPE,
  REF,
  REPOSITORY_ID_PATTERN,
  REPOSITORY_PATTERN,
  VERSION,
} from './constants.mjs';
import {asGitHubRepositoryCustodyError, GitHubRepositoryCustodyError} from './errors.mjs';

const MAX_TREE_ENTRIES = 100_000;
const MAX_BLOB_BYTES = 4 * 1024 * 1024;
const PUBLIC_VERSION = '2';

function publicationContract(version) {
  requireValue(version === VERSION || version === PUBLIC_VERSION);
  return version === VERSION
    ? {
      canonicalPublication: canonicalSuiteAnchorPublication,
      publicationDigest: computeSuiteAnchorPublicationDigest,
      canonicalPolicy: canonicalSuiteCheckpointTrustPolicy,
      policyDigest: computeSuiteCheckpointTrustPolicyDigest,
      storeIdentity: (publication) => publication.store,
    }
    : {
      canonicalPublication: canonicalSuitePublicAnchorPublication,
      publicationDigest: computeSuitePublicAnchorPublicationDigest,
      canonicalPolicy: canonicalSuitePublicCheckpointTrustPolicy,
      policyDigest: computeSuitePublicCheckpointTrustPolicyDigest,
      storeIdentity: (publication) => publication.storeCommitment,
    };
}

function requireValue(condition, code = 'github-custody.input-invalid') {
  if (!condition) throw new GitHubRepositoryCustodyError(code);
}

function exactRecord(value, fields, code = 'github-custody.input-invalid') {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value), code);
  const actual = Object.keys(value).sort();
  const expected = [...fields].sort();
  requireValue(actual.length === expected.length && actual.every((field, index) => field === expected[index]), code);
}

function normalizeRepositoryId(value) {
  const normalized = typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? String(value)
    : value;
  requireValue(typeof normalized === 'string' && REPOSITORY_ID_PATTERN.test(normalized));
  return normalized;
}

function repositoryBase(request) {
  return `repos/${request.owner}/${request.repository}`;
}

function publicationPaths(publication, publicationDigest) {
  return {
    publication: `publications/${String(publication.sequence).padStart(16, '0')}-${publicationDigest.slice('sha256:'.length)}.json`,
    head: 'publication-head.json',
    policy: `policies/${publication.trustPolicy.digest.slice('sha256:'.length)}.json`,
  };
}

function receipt({version = VERSION, outcome, publicationDigest, expectedProviderHead, observedProviderHead, publishedProviderHead = null, recovery = 'none'}) {
  const canonical = version === PUBLIC_VERSION
    ? canonicalGitHubPublicRepositoryPublicationReceipt
    : canonicalGitHubRepositoryPublicationReceipt;
  return canonical({
    version,
    outcome,
    publicationDigest,
    providerKind: PROVIDER_KIND,
    providerScope: version === PUBLIC_VERSION ? PUBLIC_PROVIDER_SCOPE : PROVIDER_SCOPE,
    expectedProviderHead,
    observedProviderHead,
    publishedProviderHead,
    recovery,
    remoteDurability: 'not-asserted',
    rollbackResistance: 'not-asserted',
  });
}

async function inspectRepository(context, request) {
  const result = await callGitHubApi(context, {method: 'GET', path: repositoryBase(request)});
  if (!result.available) return {available: false};
  const value = result.value;
  const observedIds = new Set();
  if (typeof value.id === 'number' && Number.isSafeInteger(value.id) && value.id > 0) {
    observedIds.add(String(value.id));
  } else if (typeof value.id === 'string' && REPOSITORY_ID_PATTERN.test(value.id)) {
    observedIds.add(value.id);
  }
  if (typeof value.node_id === 'string' && REPOSITORY_ID_PATTERN.test(value.node_id)) {
    observedIds.add(value.node_id);
  }
  requireValue(
    observedIds.has(request.expectedRepositoryId) &&
    value.full_name === `${request.owner}/${request.repository}` &&
    value.private === (request.expectedRepositoryVisibility === 'private') &&
    value.visibility === request.expectedRepositoryVisibility,
    'github-custody.repository-mismatch',
  );
  return {available: true};
}

async function resolveHead(context, base) {
  const result = await callGitHubApi(context, {
    method: 'GET',
    path: `${base}/git/ref/heads/${BRANCH}`,
  });
  if (!result.available) {
    return [404, 409].includes(result.status)
      ? {available: true, head: null}
      : {available: false, head: null};
  }
  const value = result.value;
  if (
    value.ref !== REF || value.object === null || typeof value.object !== 'object' ||
    value.object.type !== 'commit' || typeof value.object.sha !== 'string' ||
    !HEAD_PATTERN.test(value.object.sha)
  ) return {available: false, head: null};
  return {available: true, head: value.object.sha};
}

async function getCommit(context, base, head) {
  const result = await callGitHubApi(context, {method: 'GET', path: `${base}/git/commits/${head}`});
  if (!result.available) return null;
  const value = result.value;
  if (
    value.sha !== head || value.tree === null || typeof value.tree !== 'object' ||
    typeof value.tree.sha !== 'string' || !HEAD_PATTERN.test(value.tree.sha) ||
    !Array.isArray(value.parents) || value.parents.length > 1 ||
    value.parents.some((parent) => parent === null || typeof parent !== 'object' ||
      typeof parent.sha !== 'string' || !HEAD_PATTERN.test(parent.sha))
  ) return null;
  return {tree: value.tree.sha, parents: value.parents.map((parent) => parent.sha)};
}

async function getTree(context, base, tree) {
  const result = await callGitHubApi(context, {
    method: 'GET',
    path: `${base}/git/trees/${tree}?recursive=1`,
  });
  if (!result.available || result.value.truncated !== false || !Array.isArray(result.value.tree) ||
    result.value.tree.length > MAX_TREE_ENTRIES) return null;
  const leaves = new Map();
  for (const entry of result.value.tree) {
    if (entry === null || typeof entry !== 'object' || typeof entry.path !== 'string' ||
      entry.path.length === 0 || typeof entry.mode !== 'string' ||
      typeof entry.type !== 'string' || typeof entry.sha !== 'string' ||
      !HEAD_PATTERN.test(entry.sha)) return null;
    if (entry.type === 'tree') continue;
    if (entry.type !== 'blob' || entry.mode !== '100644' || leaves.has(entry.path)) return null;
    leaves.set(entry.path, {mode: entry.mode, type: entry.type, sha: entry.sha});
  }
  return leaves;
}

function decodeBase64(value) {
  if (typeof value !== 'string') return null;
  const compact = value.replace(/\s/gu, '');
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(compact)) return null;
  const bytes = Buffer.from(compact, 'base64');
  return bytes.byteLength <= MAX_BLOB_BYTES ? bytes : null;
}

async function getBlobBytes(context, base, sha) {
  const result = await callGitHubApi(context, {method: 'GET', path: `${base}/git/blobs/${sha}`});
  if (!result.available || result.value.sha !== sha || result.value.encoding !== 'base64') return null;
  return decodeBase64(result.value.content);
}

async function treeAndCommit(context, base, head) {
  const commit = await getCommit(context, base, head);
  if (commit === null) return null;
  const tree = await getTree(context, base, commit.tree);
  return tree === null ? null : {commit, tree};
}

async function fileAtHead(context, base, head, path) {
  const state = await treeAndCommit(context, base, head);
  const entry = state?.tree.get(path);
  return entry === undefined ? null : getBlobBytes(context, base, entry.sha);
}

function mapsEqual(left, right) {
  if (left.size !== right.size) return false;
  for (const [path, value] of left) {
    const other = right.get(path);
    if (other === undefined || value.mode !== other.mode || value.type !== other.type || value.sha !== other.sha) {
      return false;
    }
  }
  return true;
}

async function exactCommitMatches(context, base, head, expectedParent, paths, expectedBytes) {
  if (head === null) return false;
  const state = await treeAndCommit(context, base, head);
  if (state === null || state.commit.parents.length !== (expectedParent === null ? 0 : 1) ||
    (expectedParent !== null && state.commit.parents[0] !== expectedParent)) return false;
  for (const [path, bytes] of [
    [paths.publication, expectedBytes.publication],
    [paths.head, expectedBytes.head],
    [paths.policy, expectedBytes.policy],
  ]) {
    const entry = state.tree.get(path);
    if (entry === undefined) return false;
    const observed = await getBlobBytes(context, base, entry.sha);
    if (observed === null || !observed.equals(bytes)) return false;
  }
  const required = new Set([paths.publication, paths.head, paths.policy]);
  if (expectedParent === null) {
    return state.tree.size === required.size && [...state.tree.keys()].every((path) => required.has(path));
  }
  const parent = await treeAndCommit(context, base, expectedParent);
  if (parent === null) return false;
  const currentRemainder = new Map([...state.tree].filter(([path]) => !required.has(path)));
  const parentRemainder = new Map([...parent.tree].filter(([path]) => !required.has(path)));
  return mapsEqual(currentRemainder, parentRemainder);
}

function canonicalJsonBytes(value) {
  return Buffer.from(`${stableStringify(value)}\n`, 'utf8');
}

async function predecessorMatches(context, base, head, publication) {
  if (publication.sequence === 1) return head === null && publication.previousPublicationDigest === null;
  if (head === null || publication.previousPublicationDigest === null) return false;
  try {
    const headBytes = await fileAtHead(context, base, head, 'publication-head.json');
    if (headBytes === null) return false;
    const headRecord = JSON.parse(headBytes.toString('utf8'));
    exactRecord(headRecord, ['version', 'publicationDigest', 'sequence']);
    if (headRecord.version !== publication.version || headRecord.sequence !== publication.sequence - 1 ||
      headRecord.publicationDigest !== publication.previousPublicationDigest) return false;
    const predecessorPath = `publications/${String(headRecord.sequence).padStart(16, '0')}-${headRecord.publicationDigest.slice('sha256:'.length)}.json`;
    const publicationBytes = await fileAtHead(context, base, head, predecessorPath);
    if (publicationBytes === null) return false;
    const contract = publicationContract(publication.version);
    const predecessor = contract.canonicalPublication(JSON.parse(publicationBytes.toString('utf8')));
    if (!publicationBytes.equals(canonicalJsonBytes(predecessor)) ||
      contract.publicationDigest(predecessor) !== headRecord.publicationDigest ||
      stableStringify(contract.storeIdentity(predecessor)) !==
        stableStringify(contract.storeIdentity(publication))) return false;
    const policyPath = `policies/${predecessor.trustPolicy.digest.slice('sha256:'.length)}.json`;
    const policyBytes = await fileAtHead(context, base, head, policyPath);
    if (policyBytes === null) return false;
    const policy = contract.canonicalPolicy(JSON.parse(policyBytes.toString('utf8')));
    if (!policyBytes.equals(canonicalJsonBytes(policy)) ||
      contract.policyDigest(policy) !== predecessor.trustPolicy.digest) return false;
    if (publication.version === PUBLIC_VERSION) return true;
    const previousCount = predecessor.checkpoint.value.ledger.eventCount;
    const currentCount = publication.checkpoint.value.ledger.eventCount;
    return currentCount > previousCount ||
      (currentCount === previousCount && predecessor.checkpoint.digest === publication.checkpoint.digest);
  } catch {
    return false;
  }
}

async function createBlob(context, base, bytes) {
  const result = await callGitHubApi(context, {
    method: 'POST',
    path: `${base}/git/blobs`,
    body: {content: bytes.toString('base64'), encoding: 'base64'},
  });
  return result.available && typeof result.value.sha === 'string' && HEAD_PATTERN.test(result.value.sha)
    ? result.value.sha
    : null;
}

async function createTree(context, base, parentTree, entries) {
  const body = {
    tree: entries.map(([path, sha]) => ({path, mode: '100644', type: 'blob', sha})),
  };
  if (parentTree !== null) body.base_tree = parentTree;
  const result = await callGitHubApi(context, {method: 'POST', path: `${base}/git/trees`, body});
  return result.available && typeof result.value.sha === 'string' && HEAD_PATTERN.test(result.value.sha)
    ? result.value.sha
    : null;
}

async function createCommit(context, base, tree, parent, sequence) {
  const result = await callGitHubApi(context, {
    method: 'POST',
    path: `${base}/git/commits`,
    body: {
      message: `Publish suite anchor ${sequence}`,
      tree,
      parents: parent === null ? [] : [parent],
    },
  });
  return result.available && typeof result.value.sha === 'string' && HEAD_PATTERN.test(result.value.sha)
    ? result.value.sha
    : null;
}

async function moveRef(context, base, expectedHead, commit) {
  if (expectedHead === null) {
    return callGitHubApi(context, {
      method: 'POST',
      path: `${base}/git/refs`,
      body: {ref: REF, sha: commit},
    });
  }
  return callGitHubApi(context, {
    method: 'PATCH',
    path: `${base}/git/refs/heads/${BRANCH}`,
    body: {sha: commit, force: false},
  });
}

export async function publishSuiteAnchorToGitHub(request, capabilities = {}) {
  try {
    const publicPublication = request?.version === PUBLIC_VERSION;
    exactRecord(request, publicPublication ? [
      'version',
      'ghExecutable',
      'owner',
      'repository',
      'expectedRepositoryId',
      'publication',
      'expectedPublicationDigest',
      'expectedProviderHead',
      'expectedStoreCommitment',
      'expectedCheckpointCommitment',
      'storeId',
      'checkpoint',
      'expectedCheckpointDigest',
      'trustPolicy',
      'expectedTrustPolicyDigest',
      'expectedKeyPurpose',
      'expectedKeyNotAfter',
      'evaluationTime',
      'expectedSequence',
      'expectedPreviousPublicationDigest',
      'policyContext',
    ] : [
      'version',
      'ghExecutable',
      'owner',
      'repository',
      'expectedRepositoryId',
      'publication',
      'expectedPublicationDigest',
      'expectedProviderHead',
      'expectedCheckpointDigest',
      'trustPolicy',
      'expectedTrustPolicyDigest',
      'expectedSequence',
      'expectedPreviousPublicationDigest',
      'policyContext',
    ]);
    requireValue(
      (request.version === VERSION || request.version === PUBLIC_VERSION) &&
      typeof request.owner === 'string' && OWNER_PATTERN.test(request.owner) &&
      typeof request.repository === 'string' && REPOSITORY_PATTERN.test(request.repository) &&
      typeof request.expectedPublicationDigest === 'string' && DIGEST_PATTERN.test(request.expectedPublicationDigest) &&
      (request.expectedProviderHead === null || (typeof request.expectedProviderHead === 'string' &&
        HEAD_PATTERN.test(request.expectedProviderHead))),
    );
    const expectedRepositoryId = normalizeRepositoryId(request.expectedRepositoryId);
    const ghExecutable = await canonicalGhExecutable(request.ghExecutable);
    const contract = publicationContract(request.version);
    const publication = contract.canonicalPublication(request.publication);
    requireValue(publication.version === request.version);
    const publicationDigest = contract.publicationDigest(publication);
    requireValue(publicationDigest === request.expectedPublicationDigest);
    const providerReceipt = (values) => receipt({version: request.version, ...values});
    if (publicPublication) {
      verifySuitePublicAnchorPublication(publication, {
        expectedPublicationDigest: request.expectedPublicationDigest,
        expectedSequence: request.expectedSequence,
        expectedPreviousPublicationDigest: request.expectedPreviousPublicationDigest,
        expectedStoreCommitment: request.expectedStoreCommitment,
        expectedCheckpointCommitment: request.expectedCheckpointCommitment,
        storeId: request.storeId,
        checkpoint: request.checkpoint,
        expectedCheckpointDigest: request.expectedCheckpointDigest,
        trustPolicy: request.trustPolicy,
        expectedTrustPolicyDigest: request.expectedTrustPolicyDigest,
        expectedKeyPurpose: request.expectedKeyPurpose,
        expectedKeyNotAfter: request.expectedKeyNotAfter,
        evaluationTime: request.evaluationTime,
        policyContext: request.policyContext,
      });
    } else {
      verifySuiteAnchorPublication(publication, {
        expectedPublicationDigest: request.expectedPublicationDigest,
        storeId: publication.store.storeId,
        checkpoint: publication.checkpoint.value,
        expectedCheckpointDigest: request.expectedCheckpointDigest,
        trustPolicy: request.trustPolicy,
        expectedTrustPolicyDigest: request.expectedTrustPolicyDigest,
        expectedSequence: request.expectedSequence,
        expectedPreviousPublicationDigest: request.expectedPreviousPublicationDigest,
        policyContext: request.policyContext,
      });
    }
    requireValue(
      (publication.sequence === 1 && request.expectedProviderHead === null) ||
      (publication.sequence > 1 && request.expectedProviderHead !== null),
    );
    const policy = contract.canonicalPolicy(request.trustPolicy);
    requireValue(contract.policyDigest(policy) === request.expectedTrustPolicyDigest);
    const context = createGitHubApiContext(ghExecutable, capabilities);
    const normalizedRequest = {
      ...request,
      expectedRepositoryId,
      expectedRepositoryVisibility: publicPublication ? 'public' : 'private',
    };
    const repositoryInspection = await inspectRepository(context, normalizedRequest);
    if (!repositoryInspection.available) {
      return providerReceipt({
        outcome: 'unavailable', publicationDigest,
        expectedProviderHead: request.expectedProviderHead, observedProviderHead: null,
      });
    }
    const base = repositoryBase(request);
    const paths = publicationPaths(publication, publicationDigest);
    const expectedBytes = {
      publication: canonicalJsonBytes(publication),
      head: canonicalJsonBytes({version: publication.version, publicationDigest, sequence: publication.sequence}),
      policy: canonicalJsonBytes(policy),
    };
    const initial = await resolveHead(context, base);
    if (!initial.available) {
      return providerReceipt({
        outcome: 'unavailable', publicationDigest,
        expectedProviderHead: request.expectedProviderHead, observedProviderHead: null,
      });
    }
    if (initial.head !== request.expectedProviderHead) {
      if (await exactCommitMatches(
        context, base, initial.head, request.expectedProviderHead, paths, expectedBytes,
      )) {
        return providerReceipt({
          outcome: 'published', publicationDigest,
          expectedProviderHead: request.expectedProviderHead,
          observedProviderHead: initial.head,
          publishedProviderHead: initial.head,
          recovery: 'lost-response-confirmed',
        });
      }
      return providerReceipt({
        outcome: 'diverged', publicationDigest,
        expectedProviderHead: request.expectedProviderHead, observedProviderHead: initial.head,
      });
    }
    if (!await predecessorMatches(context, base, initial.head, publication)) {
      return providerReceipt({
        outcome: 'diverged', publicationDigest,
        expectedProviderHead: request.expectedProviderHead, observedProviderHead: initial.head,
      });
    }
    const parentCommit = initial.head === null ? null : await getCommit(context, base, initial.head);
    if (initial.head !== null && parentCommit === null) {
      return providerReceipt({
        outcome: 'unavailable', publicationDigest,
        expectedProviderHead: request.expectedProviderHead, observedProviderHead: initial.head,
      });
    }
    const blobs = [];
    for (const [path, bytes] of [
      [paths.publication, expectedBytes.publication],
      [paths.head, expectedBytes.head],
      [paths.policy, expectedBytes.policy],
    ]) {
      const sha = await createBlob(context, base, bytes);
      if (sha === null) {
        return providerReceipt({
          outcome: 'unavailable', publicationDigest,
          expectedProviderHead: request.expectedProviderHead, observedProviderHead: initial.head,
        });
      }
      blobs.push([path, sha]);
    }
    const tree = await createTree(context, base, parentCommit?.tree ?? null, blobs);
    if (tree === null) {
      return providerReceipt({
        outcome: 'unavailable', publicationDigest,
        expectedProviderHead: request.expectedProviderHead, observedProviderHead: initial.head,
      });
    }
    const commit = await createCommit(context, base, tree, initial.head, publication.sequence);
    if (commit === null || !await exactCommitMatches(
      context, base, commit, initial.head, paths, expectedBytes,
    )) {
      return providerReceipt({
        outcome: 'unavailable', publicationDigest,
        expectedProviderHead: request.expectedProviderHead, observedProviderHead: initial.head,
      });
    }
    const mutation = await moveRef(context, base, initial.head, commit);
    const final = await resolveHead(context, base);
    if (!final.available) {
      return providerReceipt({
        outcome: 'pending', publicationDigest,
        expectedProviderHead: request.expectedProviderHead, observedProviderHead: null,
      });
    }
    if (final.head === commit && await exactCommitMatches(
      context, base, final.head, initial.head, paths, expectedBytes,
    )) {
      return providerReceipt({
        outcome: 'published', publicationDigest,
        expectedProviderHead: request.expectedProviderHead,
        observedProviderHead: final.head,
        publishedProviderHead: final.head,
        recovery: mutation.available ? 'none' : 'lost-response-confirmed',
      });
    }
    if (final.head === initial.head) {
      return providerReceipt({
        outcome: mutation.available ? 'pending' : 'unavailable', publicationDigest,
        expectedProviderHead: request.expectedProviderHead, observedProviderHead: final.head,
      });
    }
    return providerReceipt({
      outcome: 'diverged', publicationDigest,
      expectedProviderHead: request.expectedProviderHead, observedProviderHead: final.head,
    });
  } catch (error) {
    throw asGitHubRepositoryCustodyError(error);
  }
}
