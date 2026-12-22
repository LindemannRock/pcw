/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize, compareStrings} from '@proof-carrying-workflows/kernel';
import {
  createStoreManifest,
  computeCheckpointDigest,
  validateCheckpoint,
} from '@proof-carrying-workflows/suite-store/contracts';
import {publicKeyFromRecord} from '@proof-carrying-workflows/authenticated-provenance/keys';

import {
  ALGORITHM,
  DIGEST_PATTERN,
  ID_PATTERN,
  POLICY_CONTENT_FORMAT,
  POLICY_FORMAT,
  ROLE,
  SUBJECT_FORMAT,
  VERSION,
} from './constants.mjs';
import {digestValue} from './digests.mjs';
import {asSuiteCheckpointAnchorError} from './errors.mjs';
import {requireExactRecord, requireValue} from './structure.mjs';

function canonicalPolicyKey(value, code) {
  requireExactRecord(value, ['keyId', 'algorithm', 'publicKey', 'roles', 'status'], code);
  requireValue(value.algorithm === ALGORITHM, code);
  let parsed;
  try {
    parsed = publicKeyFromRecord(value.publicKey);
  } catch {
    throw asSuiteCheckpointAnchorError(null, code);
  }
  requireValue(parsed.keyId === value.keyId, code);
  requireValue(Array.isArray(value.roles) && value.roles.length === 1 && value.roles[0] === ROLE, code);
  requireValue(value.status === 'active' || value.status === 'revoked', code);
  return canonicalize({...value, roles: [ROLE]});
}

export function canonicalSuiteCheckpointTrustPolicy(policy) {
  const code = 'suite-checkpoint-anchor.policy-invalid';
  try {
    requireExactRecord(policy, ['version', 'format', 'id', 'generation', 'keys'], code);
    requireValue(
      policy.version === VERSION && policy.format === POLICY_FORMAT &&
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

export function computeSuiteCheckpointTrustPolicyDigest(policy) {
  return digestValue({
    version: VERSION,
    format: POLICY_CONTENT_FORMAT,
    policy: canonicalSuiteCheckpointTrustPolicy(policy),
  });
}

export function validateAnchoredSuiteCheckpointTrustPolicy(policy, expectedDigest) {
  requireValue(
    typeof expectedDigest === 'string' && DIGEST_PATTERN.test(expectedDigest),
    'suite-checkpoint-anchor.input-invalid',
  );
  const canonical = canonicalSuiteCheckpointTrustPolicy(policy);
  requireValue(
    computeSuiteCheckpointTrustPolicyDigest(canonical) === expectedDigest,
    'suite-checkpoint-anchor.policy-anchor-mismatch',
  );
  return canonical;
}

export function authorizedSuiteCheckpointPolicyKey(policy, keyId) {
  const key = policy.keys.find((candidate) => candidate.keyId === keyId);
  requireValue(
    key !== undefined && key.status === 'active' && key.roles[0] === ROLE,
    'suite-checkpoint-anchor.key-unauthorized',
  );
  return key;
}

function canonicalCheckpoint(checkpoint, expectedDigest, code) {
  requireValue(typeof expectedDigest === 'string' && DIGEST_PATTERN.test(expectedDigest), code);
  let canonical;
  try {
    canonical = validateCheckpoint(checkpoint);
  } catch {
    throw asSuiteCheckpointAnchorError(null, 'suite-checkpoint-anchor.checkpoint-invalid');
  }
  requireValue(computeCheckpointDigest(canonical) === expectedDigest, 'suite-checkpoint-anchor.checkpoint-anchor-mismatch');
  return canonical;
}

export function canonicalSuiteCheckpointAnchorSubject(subject) {
  const code = 'suite-checkpoint-anchor.subject-invalid';
  try {
    requireExactRecord(subject, [
      'version',
      'format',
      'store',
      'checkpoint',
      'checkpointDigest',
      'trustPolicy',
    ], code);
    requireValue(subject.version === VERSION && subject.format === SUBJECT_FORMAT, code);
    requireExactRecord(subject.store, ['storeId', 'storeDigest'], code);
    requireValue(typeof subject.store.storeId === 'string' && ID_PATTERN.test(subject.store.storeId), code);
    requireValue(typeof subject.store.storeDigest === 'string' && DIGEST_PATTERN.test(subject.store.storeDigest), code);
    requireValue(typeof subject.checkpointDigest === 'string' && DIGEST_PATTERN.test(subject.checkpointDigest), code);
    const checkpoint = canonicalCheckpoint(subject.checkpoint, subject.checkpointDigest, code);
    const expectedStoreDigest = digestValue(createStoreManifest(subject.store.storeId));
    requireValue(
      checkpoint.storeDigest === expectedStoreDigest && subject.store.storeDigest === expectedStoreDigest,
      code,
    );
    requireExactRecord(subject.trustPolicy, ['id', 'generation', 'digest'], code);
    requireValue(
      typeof subject.trustPolicy.id === 'string' && ID_PATTERN.test(subject.trustPolicy.id) &&
      Number.isSafeInteger(subject.trustPolicy.generation) && subject.trustPolicy.generation > 0 &&
      typeof subject.trustPolicy.digest === 'string' && DIGEST_PATTERN.test(subject.trustPolicy.digest),
      code,
    );
    return canonicalize({...subject, checkpoint});
  } catch (error) {
    throw asSuiteCheckpointAnchorError(error, code);
  }
}

export function buildSuiteCheckpointAnchorSubject({
  storeId,
  checkpoint,
  expectedCheckpointDigest,
  trustPolicy,
  expectedTrustPolicyDigest,
}) {
  try {
    const policy = validateAnchoredSuiteCheckpointTrustPolicy(trustPolicy, expectedTrustPolicyDigest);
    const canonicalCheckpointValue = canonicalCheckpoint(
      checkpoint,
      expectedCheckpointDigest,
      'suite-checkpoint-anchor.input-invalid',
    );
    const storeManifest = createStoreManifest(storeId);
    const storeDigest = digestValue(storeManifest);
    requireValue(canonicalCheckpointValue.storeDigest === storeDigest, 'suite-checkpoint-anchor.checkpoint-anchor-mismatch');
    return canonicalSuiteCheckpointAnchorSubject({
      version: VERSION,
      format: SUBJECT_FORMAT,
      store: {storeId: storeManifest.storeId, storeDigest},
      checkpoint: canonicalCheckpointValue,
      checkpointDigest: expectedCheckpointDigest,
      trustPolicy: {id: policy.id, generation: policy.generation, digest: expectedTrustPolicyDigest},
    });
  } catch (error) {
    throw asSuiteCheckpointAnchorError(error, 'suite-checkpoint-anchor.input-invalid');
  }
}

export const SUITE_CHECKPOINT_ANCHOR_ROLE = ROLE;
export const SUITE_CHECKPOINT_TRUST_POLICY_FORMAT = POLICY_FORMAT;
export const SUITE_CHECKPOINT_ANCHOR_SUBJECT_FORMAT = SUBJECT_FORMAT;
