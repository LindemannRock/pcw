/** @copyright Copyright (c) 2026 LindemannRock */
import {createPublicKey, KeyObject, sign, verify} from 'node:crypto';

import {canonicalize, compareStrings, stableStringify} from '@proof-carrying-workflows/kernel';

import {
  ALGORITHM,
  BASE64URL_PATTERN,
  DIGEST_PATTERN,
  ID_PATTERN,
  SIGNATURE_ENCODING,
} from './constants.mjs';
import {digestValue} from './digests.mjs';
import {asAuthenticatedProvenanceError} from './errors.mjs';
import {
  keyIdFromPublicKey,
  publicKeyFromRecord,
  publicKeyRecordFromKey,
  validateKeyId,
} from './keys.mjs';
import {canonicalEqual, requireExactRecord, requireValue} from './structure.mjs';

const VERSION = '2';
const ROLE = 'external-runtime-runner';
const POLICY_FORMAT = 'proof-carrying-workflows.external-runtime-runner-trust-policy';
const POLICY_CONTENT_FORMAT = `${POLICY_FORMAT}-content`;
const SUBJECT_FORMAT = 'proof-carrying-workflows.external-runtime-subject';
const ATTESTATION_FORMAT = 'proof-carrying-workflows.external-runtime-attestation';
const SIGNATURE_CONTENT_FORMAT = `${ATTESTATION_FORMAT}-signature-content`;
const CHALLENGE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/u;
const SNAPSHOT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/u;

function canonicalPolicyKey(record, code) {
  requireExactRecord(record, ['keyId', 'algorithm', 'publicKey', 'roles', 'status'], code);
  validateKeyId(record.keyId, code);
  requireValue(record.algorithm === ALGORITHM, code);
  const parsed = publicKeyFromRecord(record.publicKey, code);
  requireValue(parsed.keyId === record.keyId, code);
  requireValue(Array.isArray(record.roles) && record.roles.length === 1 && record.roles[0] === ROLE, code);
  requireValue(record.status === 'active' || record.status === 'revoked', code);
  return canonicalize({...record, roles: [ROLE]});
}

export function canonicalExternalRuntimeTrustPolicy(policy) {
  const code = 'authenticated-provenance.runtime-policy-invalid';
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
    throw asAuthenticatedProvenanceError(error, code);
  }
}

export function computeExternalRuntimeTrustPolicyDigest(policy) {
  return digestValue({
    version: VERSION,
    format: POLICY_CONTENT_FORMAT,
    policy: canonicalExternalRuntimeTrustPolicy(policy),
  });
}

function anchoredPolicy(policy, expectedDigest) {
  requireValue(typeof expectedDigest === 'string' && DIGEST_PATTERN.test(expectedDigest), 'authenticated-provenance.input-invalid');
  const canonical = canonicalExternalRuntimeTrustPolicy(policy);
  requireValue(computeExternalRuntimeTrustPolicyDigest(canonical) === expectedDigest, 'authenticated-provenance.policy-anchor-mismatch');
  return canonical;
}

function authorizedKey(policy, keyId) {
  const key = policy.keys.find((candidate) => candidate.keyId === keyId);
  requireValue(key !== undefined && key.status === 'active' && key.roles[0] === ROLE, 'authenticated-provenance.key-unauthorized');
  return key;
}

export function canonicalExternalRuntimeSubject(subject) {
  const code = 'authenticated-provenance.runtime-subject-invalid';
  try {
    requireExactRecord(subject, [
      'version', 'format', 'authorityDigest', 'fullPlanDigest',
      'evidenceArtifactDigest', 'observationDigest', 'candidate',
      'evidenceRecordSetDigest', 'challenge', 'runtimeTrustPolicy',
    ], code);
    requireValue(
      subject.version === VERSION && subject.format === SUBJECT_FORMAT &&
      DIGEST_PATTERN.test(subject.authorityDigest) &&
      DIGEST_PATTERN.test(subject.fullPlanDigest) &&
      DIGEST_PATTERN.test(subject.evidenceArtifactDigest) &&
      DIGEST_PATTERN.test(subject.observationDigest) &&
      DIGEST_PATTERN.test(subject.evidenceRecordSetDigest) &&
      CHALLENGE_PATTERN.test(subject.challenge),
      code,
    );
    requireExactRecord(subject.candidate, ['baselineSnapshot', 'resultSnapshot'], code);
    requireValue(SNAPSHOT_PATTERN.test(subject.candidate.baselineSnapshot) && SNAPSHOT_PATTERN.test(subject.candidate.resultSnapshot), code);
    requireExactRecord(subject.runtimeTrustPolicy, ['id', 'generation', 'digest'], code);
    requireValue(
      ID_PATTERN.test(subject.runtimeTrustPolicy.id) &&
      Number.isSafeInteger(subject.runtimeTrustPolicy.generation) && subject.runtimeTrustPolicy.generation > 0 &&
      DIGEST_PATTERN.test(subject.runtimeTrustPolicy.digest),
      code,
    );
    return canonicalize(subject);
  } catch (error) {
    throw asAuthenticatedProvenanceError(error, code);
  }
}

function signaturePreimage(attestation) {
  return Buffer.from(stableStringify(canonicalize({
    version: VERSION,
    format: SIGNATURE_CONTENT_FORMAT,
    attestation: {...attestation, signature: {encoding: SIGNATURE_ENCODING, value: ''}},
  })), 'utf8');
}

function validatePrivateKey(key) {
  requireValue(key instanceof KeyObject && key.type === 'private' && key.asymmetricKeyType === ALGORITHM, 'authenticated-provenance.key-invalid');
  return key;
}

export function validateExternalRuntimeSigningAuthority(request) {
  try {
    requireExactRecord(request, ['trustPolicy', 'expectedTrustPolicyDigest', 'privateKey'], 'authenticated-provenance.input-invalid');
    const policy = anchoredPolicy(request.trustPolicy, request.expectedTrustPolicyDigest);
    const privateKey = validatePrivateKey(request.privateKey);
    const publicKey = createPublicKey(privateKey);
    const keyId = keyIdFromPublicKey(publicKey);
    const policyKey = authorizedKey(policy, keyId);
    requireValue(publicKeyRecordFromKey(publicKey).value === policyKey.publicKey.value, 'authenticated-provenance.key-unauthorized');
    return canonicalize({
      version: VERSION,
      policy: {id: policy.id, generation: policy.generation, digest: request.expectedTrustPolicyDigest},
      keyId,
      role: ROLE,
    });
  } catch (error) {
    throw asAuthenticatedProvenanceError(error, 'authenticated-provenance.input-invalid');
  }
}

export function createExternalRuntimeAttestation(request) {
  try {
    requireExactRecord(request, ['version', 'subject', 'trustPolicy', 'expectedTrustPolicyDigest', 'privateKey'], 'authenticated-provenance.input-invalid');
    requireValue(request.version === VERSION, 'authenticated-provenance.input-invalid');
    const subject = canonicalExternalRuntimeSubject(request.subject);
    const signingAuthority = validateExternalRuntimeSigningAuthority({
      trustPolicy: request.trustPolicy,
      expectedTrustPolicyDigest: request.expectedTrustPolicyDigest,
      privateKey: request.privateKey,
    });
    const policy = anchoredPolicy(request.trustPolicy, request.expectedTrustPolicyDigest);
    requireValue(canonicalEqual(subject.runtimeTrustPolicy, {
      id: policy.id,
      generation: policy.generation,
      digest: request.expectedTrustPolicyDigest,
    }), 'authenticated-provenance.policy-anchor-mismatch');
    const privateKey = request.privateKey;
    const keyId = signingAuthority.keyId;
    const unsigned = canonicalize({
      version: VERSION,
      format: ATTESTATION_FORMAT,
      subject,
      signer: {
        keyId,
        role: ROLE,
        algorithm: ALGORITHM,
        trustPolicy: {id: policy.id, generation: policy.generation, digest: request.expectedTrustPolicyDigest},
      },
      signature: {encoding: SIGNATURE_ENCODING, value: ''},
    });
    const value = sign(null, signaturePreimage(unsigned), privateKey).toString('base64url');
    return canonicalize({...unsigned, signature: {encoding: SIGNATURE_ENCODING, value}});
  } catch (error) {
    throw asAuthenticatedProvenanceError(error, 'authenticated-provenance.input-invalid');
  }
}

function validateAttestation(attestation) {
  requireExactRecord(attestation, ['version', 'format', 'subject', 'signer', 'signature']);
  requireValue(attestation.version === VERSION && attestation.format === ATTESTATION_FORMAT);
  canonicalExternalRuntimeSubject(attestation.subject);
  requireExactRecord(attestation.signer, ['keyId', 'role', 'algorithm', 'trustPolicy']);
  validateKeyId(attestation.signer.keyId, 'authenticated-provenance.attestation-invalid');
  requireValue(attestation.signer.role === ROLE && attestation.signer.algorithm === ALGORITHM);
  requireExactRecord(attestation.signer.trustPolicy, ['id', 'generation', 'digest']);
  requireValue(ID_PATTERN.test(attestation.signer.trustPolicy.id) && Number.isSafeInteger(attestation.signer.trustPolicy.generation) && attestation.signer.trustPolicy.generation > 0 && DIGEST_PATTERN.test(attestation.signer.trustPolicy.digest));
  requireExactRecord(attestation.signature, ['encoding', 'value']);
  requireValue(attestation.signature.encoding === SIGNATURE_ENCODING && typeof attestation.signature.value === 'string' && BASE64URL_PATTERN.test(attestation.signature.value));
  const signature = Buffer.from(attestation.signature.value, 'base64url');
  requireValue(signature.length === 64 && signature.toString('base64url') === attestation.signature.value);
  return signature;
}

export function verifyExternalRuntimeAttestation(attestation, options) {
  try {
    requireExactRecord(options, ['expectedSubject', 'trustPolicy', 'expectedTrustPolicyDigest'], 'authenticated-provenance.input-invalid');
    const signature = validateAttestation(attestation);
    const expectedSubject = canonicalExternalRuntimeSubject(options.expectedSubject);
    const policy = anchoredPolicy(options.trustPolicy, options.expectedTrustPolicyDigest);
    requireValue(canonicalEqual(expectedSubject.runtimeTrustPolicy, {
      id: policy.id,
      generation: policy.generation,
      digest: options.expectedTrustPolicyDigest,
    }), 'authenticated-provenance.policy-anchor-mismatch');
    requireValue(
      attestation.signer.trustPolicy.id === policy.id &&
      attestation.signer.trustPolicy.generation === policy.generation &&
      attestation.signer.trustPolicy.digest === options.expectedTrustPolicyDigest,
      'authenticated-provenance.policy-anchor-mismatch',
    );
    const policyKey = authorizedKey(policy, attestation.signer.keyId);
    requireValue(canonicalEqual(attestation.subject, expectedSubject), 'authenticated-provenance.subject-mismatch');
    const publicKey = publicKeyFromRecord(policyKey.publicKey).publicKey;
    requireValue(verify(null, signaturePreimage(attestation), publicKey, signature), 'authenticated-provenance.signature-invalid');
    return canonicalize({
      version: VERSION,
      attestationValid: true,
      signatureValid: true,
      policyAuthorized: true,
      role: ROLE,
      keyId: policyKey.keyId,
      trustPolicyDigest: options.expectedTrustPolicyDigest,
      subject: expectedSubject,
    });
  } catch (error) {
    throw asAuthenticatedProvenanceError(error);
  }
}

export const EXTERNAL_RUNTIME_ROLE = ROLE;
export const EXTERNAL_RUNTIME_POLICY_FORMAT = POLICY_FORMAT;
export const EXTERNAL_RUNTIME_SUBJECT_FORMAT = SUBJECT_FORMAT;
