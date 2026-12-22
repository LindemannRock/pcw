/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize, compareStrings} from '@proof-carrying-workflows/kernel';

import {
  ALGORITHM,
  DIGEST_PATTERN,
  ID_PATTERN,
  POLICY_FORMAT,
  POLICY_PREIMAGE_FORMAT,
  ROLE,
  VERSION,
} from './constants.mjs';
import {digestValue} from './digests.mjs';
import {asAuthenticatedProvenanceError} from './errors.mjs';
import {publicKeyFromRecord, validateKeyId} from './keys.mjs';
import {requireExactRecord, requireValue} from './structure.mjs';

function canonicalPolicyKey(record, code) {
  requireExactRecord(
    record,
    ['keyId', 'algorithm', 'publicKey', 'roles', 'status'],
    code,
  );
  validateKeyId(record.keyId, code);
  requireValue(record.algorithm === ALGORITHM, code);
  const parsed = publicKeyFromRecord(record.publicKey, code);
  requireValue(parsed.keyId === record.keyId, code);
  requireValue(
    Array.isArray(record.roles) &&
      record.roles.length === 1 &&
      record.roles[0] === ROLE,
    code,
  );
  requireValue(record.status === 'active' || record.status === 'revoked', code);
  return canonicalize({
    keyId: record.keyId,
    algorithm: ALGORITHM,
    publicKey: record.publicKey,
    roles: [ROLE],
    status: record.status,
  });
}

export function canonicalTrustPolicy(
  policy,
  code = 'authenticated-provenance.policy-invalid',
) {
  try {
    requireExactRecord(policy, ['version', 'format', 'id', 'generation', 'keys'], code);
    requireValue(
      policy.version === VERSION &&
        policy.format === POLICY_FORMAT &&
        typeof policy.id === 'string' &&
        ID_PATTERN.test(policy.id) &&
        Number.isSafeInteger(policy.generation) &&
        policy.generation > 0 &&
        Array.isArray(policy.keys) &&
        policy.keys.length > 0,
      code,
    );
    const keys = policy.keys
      .map((key) => canonicalPolicyKey(key, code))
      .sort((left, right) => compareStrings(left.keyId, right.keyId));
    requireValue(new Set(keys.map((key) => key.keyId)).size === keys.length, code);
    return canonicalize({
      version: VERSION,
      format: POLICY_FORMAT,
      id: policy.id,
      generation: policy.generation,
      keys,
    });
  } catch (error) {
    throw asAuthenticatedProvenanceError(error, code);
  }
}

export function computeTrustPolicyDigest(policy) {
  const canonicalPolicy = canonicalTrustPolicy(
    policy,
    'authenticated-provenance.input-invalid',
  );
  return digestValue({
    version: VERSION,
    format: POLICY_PREIMAGE_FORMAT,
    policy: canonicalPolicy,
  });
}

export function validatePolicyAnchor(policy, expectedTrustPolicyDigest, code) {
  requireValue(
    typeof expectedTrustPolicyDigest === 'string' &&
      DIGEST_PATTERN.test(expectedTrustPolicyDigest),
    code,
  );
  const canonicalPolicy = canonicalTrustPolicy(policy);
  requireValue(
    computeTrustPolicyDigest(canonicalPolicy) === expectedTrustPolicyDigest,
    'authenticated-provenance.policy-anchor-mismatch',
  );
  return canonicalPolicy;
}

export function authorizedPolicyKey(policy, keyId) {
  const key = policy.keys.find((candidate) => candidate.keyId === keyId);
  requireValue(
    key !== undefined &&
      key.status === 'active' &&
      key.roles.includes(ROLE),
    'authenticated-provenance.key-unauthorized',
  );
  return key;
}
