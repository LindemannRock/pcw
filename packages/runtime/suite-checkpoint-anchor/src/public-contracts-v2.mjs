/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize, compareStrings} from '@proof-carrying-workflows/kernel';
import {
  computeCheckpointDigest,
  createStoreManifest,
  validateCheckpoint,
} from '@proof-carrying-workflows/suite-store/contracts';
import {publicKeyFromRecord} from '@proof-carrying-workflows/authenticated-provenance/keys';

import {digestValue} from './digests.mjs';
import {asSuiteCheckpointAnchorError} from './errors.mjs';
import {computeSuiteCheckpointTargetMerkleRoot} from './public-merkle-v2.mjs';
import {
  ALGORITHM,
  DIGEST_PATTERN,
  ID_PATTERN,
  INSTANT_PATTERN,
  MAX_TARGET_TREE_SIZE,
  PILOT_PURPOSE,
  PUBLIC_POLICY_CONTENT_FORMAT,
  PUBLIC_POLICY_FORMAT,
  PUBLIC_SUBJECT_FORMAT,
  PUBLIC_VERSION,
  ROLE,
  STORE_COMMITMENT_FORMAT,
  TREE_ALGORITHM,
} from './public-constants-v2.mjs';
import {requireExactRecord, requireValue} from './structure.mjs';

export function canonicalSuitePublicCheckpointInstant(value, code = 'suite-checkpoint-anchor.input-invalid') {
  requireValue(typeof value === 'string' && INSTANT_PATTERN.test(value), code);
  const timestamp = Date.parse(value);
  requireValue(Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value.replace('Z', '.000Z'), code);
  return timestamp;
}

function policyReference(value, code) {
  requireExactRecord(value, ['id', 'generation', 'digest'], code);
  requireValue(
    typeof value.id === 'string' && ID_PATTERN.test(value.id) &&
    Number.isSafeInteger(value.generation) && value.generation > 0 &&
    typeof value.digest === 'string' && DIGEST_PATTERN.test(value.digest),
    code,
  );
  return canonicalize(value);
}

function canonicalPolicyKey(value, code) {
  requireExactRecord(value, [
    'keyId', 'algorithm', 'publicKey', 'roles', 'status', 'purpose', 'notAfter',
  ], code);
  requireValue(value.algorithm === ALGORITHM, code);
  let parsed;
  try {
    parsed = publicKeyFromRecord(value.publicKey);
  } catch {
    throw asSuiteCheckpointAnchorError(null, code);
  }
  requireValue(
    parsed.keyId === value.keyId && Array.isArray(value.roles) && value.roles.length === 1 &&
    value.roles[0] === ROLE && ['active', 'revoked'].includes(value.status) &&
    value.purpose === PILOT_PURPOSE,
    code,
  );
  canonicalSuitePublicCheckpointInstant(value.notAfter, code);
  return canonicalize({...value, roles: [ROLE]});
}

export function canonicalSuitePublicCheckpointTrustPolicy(policy) {
  const code = 'suite-checkpoint-anchor.public-policy-invalid';
  try {
    requireExactRecord(policy, ['version', 'format', 'id', 'generation', 'keys'], code);
    requireValue(
      policy.version === PUBLIC_VERSION && policy.format === PUBLIC_POLICY_FORMAT &&
      typeof policy.id === 'string' && ID_PATTERN.test(policy.id) &&
      Number.isSafeInteger(policy.generation) && policy.generation > 0 &&
      Array.isArray(policy.keys) && policy.keys.length > 0,
      code,
    );
    const keys = policy.keys.map((key) => canonicalPolicyKey(key, code))
      .sort((left, right) => compareStrings(left.keyId, right.keyId));
    requireValue(new Set(keys.map(({keyId}) => keyId)).size === keys.length, code);
    return canonicalize({...policy, keys});
  } catch (error) {
    throw asSuiteCheckpointAnchorError(error, code);
  }
}

export function computeSuitePublicCheckpointTrustPolicyDigest(policy) {
  return digestValue({
    version: PUBLIC_VERSION,
    format: PUBLIC_POLICY_CONTENT_FORMAT,
    policy: canonicalSuitePublicCheckpointTrustPolicy(policy),
  });
}

export function validateAnchoredSuitePublicCheckpointTrustPolicy(policy, expectedDigest) {
  requireValue(
    typeof expectedDigest === 'string' && DIGEST_PATTERN.test(expectedDigest),
    'suite-checkpoint-anchor.input-invalid',
  );
  const canonical = canonicalSuitePublicCheckpointTrustPolicy(policy);
  requireValue(
    computeSuitePublicCheckpointTrustPolicyDigest(canonical) === expectedDigest,
    'suite-checkpoint-anchor.policy-anchor-mismatch',
  );
  return canonical;
}

export function authorizedSuitePublicCheckpointPolicyKey(policy, {
  keyId,
  expectedPurpose,
  expectedNotAfter,
  evaluationTime,
}) {
  const code = 'suite-checkpoint-anchor.key-unauthorized';
  const key = policy.keys.find((candidate) => candidate.keyId === keyId);
  requireValue(
    key !== undefined && key.status === 'active' && key.roles[0] === ROLE &&
    expectedPurpose === PILOT_PURPOSE && key.purpose === expectedPurpose &&
    typeof expectedNotAfter === 'string' && key.notAfter === expectedNotAfter,
    code,
  );
  requireValue(
    canonicalSuitePublicCheckpointInstant(evaluationTime, code) <
    canonicalSuitePublicCheckpointInstant(key.notAfter, code),
    code,
  );
  return key;
}

export function computeSuiteStorePublicCommitment(storeId) {
  try {
    const manifest = createStoreManifest(storeId);
    return digestValue({
      version: PUBLIC_VERSION,
      format: STORE_COMMITMENT_FORMAT,
      storeDigest: digestValue(manifest),
    });
  } catch (error) {
    throw asSuiteCheckpointAnchorError(error, 'suite-checkpoint-anchor.input-invalid');
  }
}

function checkpointCommitment(value, code) {
  requireExactRecord(value, ['checkpointDigest', 'targetTree'], code);
  requireValue(typeof value.checkpointDigest === 'string' && DIGEST_PATTERN.test(value.checkpointDigest), code);
  requireExactRecord(value.targetTree, ['algorithm', 'treeSize', 'rootDigest'], code);
  requireValue(
    value.targetTree.algorithm === TREE_ALGORITHM &&
    Number.isSafeInteger(value.targetTree.treeSize) && value.targetTree.treeSize >= 0 &&
    value.targetTree.treeSize <= MAX_TARGET_TREE_SIZE &&
    typeof value.targetTree.rootDigest === 'string' && DIGEST_PATTERN.test(value.targetTree.rootDigest),
    code,
  );
  return canonicalize(value);
}

export function canonicalSuitePublicCheckpointAnchorSubject(subject) {
  const code = 'suite-checkpoint-anchor.public-subject-invalid';
  try {
    requireExactRecord(subject, [
      'version', 'format', 'storeCommitment', 'checkpointCommitment', 'trustPolicy',
    ], code);
    requireValue(
      subject.version === PUBLIC_VERSION && subject.format === PUBLIC_SUBJECT_FORMAT &&
      typeof subject.storeCommitment === 'string' && DIGEST_PATTERN.test(subject.storeCommitment),
      code,
    );
    return canonicalize({
      ...subject,
      checkpointCommitment: checkpointCommitment(subject.checkpointCommitment, code),
      trustPolicy: policyReference(subject.trustPolicy, code),
    });
  } catch (error) {
    throw asSuiteCheckpointAnchorError(error, code);
  }
}

export function buildSuitePublicCheckpointAnchorSubject({
  storeId,
  checkpoint,
  expectedCheckpointDigest,
  trustPolicy,
  expectedTrustPolicyDigest,
}) {
  try {
    const policy = validateAnchoredSuitePublicCheckpointTrustPolicy(trustPolicy, expectedTrustPolicyDigest);
    const canonicalCheckpoint = validateCheckpoint(checkpoint);
    requireValue(
      computeCheckpointDigest(canonicalCheckpoint) === expectedCheckpointDigest,
      'suite-checkpoint-anchor.checkpoint-anchor-mismatch',
    );
    const manifest = createStoreManifest(storeId);
    requireValue(
      canonicalCheckpoint.storeDigest === digestValue(manifest),
      'suite-checkpoint-anchor.checkpoint-anchor-mismatch',
    );
    return canonicalSuitePublicCheckpointAnchorSubject({
      version: PUBLIC_VERSION,
      format: PUBLIC_SUBJECT_FORMAT,
      storeCommitment: computeSuiteStorePublicCommitment(storeId),
      checkpointCommitment: {
        checkpointDigest: expectedCheckpointDigest,
        targetTree: computeSuiteCheckpointTargetMerkleRoot(canonicalCheckpoint),
      },
      trustPolicy: {id: policy.id, generation: policy.generation, digest: expectedTrustPolicyDigest},
    });
  } catch (error) {
    throw asSuiteCheckpointAnchorError(error, 'suite-checkpoint-anchor.input-invalid');
  }
}

export const SUITE_PUBLIC_CHECKPOINT_ANCHOR_ROLE = ROLE;
export const SUITE_PUBLIC_CHECKPOINT_TRUST_POLICY_FORMAT = PUBLIC_POLICY_FORMAT;
export const SUITE_PUBLIC_CHECKPOINT_ANCHOR_SUBJECT_FORMAT = PUBLIC_SUBJECT_FORMAT;
export const SUITE_PUBLIC_CHECKPOINT_PILOT_PURPOSE = PILOT_PURPOSE;
