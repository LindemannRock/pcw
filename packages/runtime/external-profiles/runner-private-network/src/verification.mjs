/** @copyright Copyright (c) 2026 LindemannRock */
import {verify} from 'node:crypto';
import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';
import {publicKeyFromRecord} from '@proof-carrying-workflows/authenticated-provenance/keys';
import {verifyEvidenceRunArtifact} from '@proof-carrying-workflows/evidence/verification';

import {ATTESTATION_FORMAT, ROLE, VERSION} from './constants.mjs';
import {
  canonicalRunnerPrivateNetworkTrustPolicy, computeRunnerPrivateNetworkAuthorityDigest,
  computeRunnerPrivateNetworkPlanDigest, computeRunnerPrivateNetworkTrustPolicyDigest,
  runnerPrivateNetworkSubject, validatePlanAgainstRunnerPrivateNetworkAuthority,
  validateRunnerPrivateNetworkEnvelope,
} from './contracts.mjs';
import {fail} from './errors.mjs';
import {runnerPrivateNetworkSignaturePreimage} from './signature.mjs';

function same(a, b) { return stableStringify(canonicalize(a)) === stableStringify(canonicalize(b)); }

export function verifyRunnerPrivateNetworkEnvelope(value, {plan, authority, expectedPlanDigest, expectedAuthorityDigest, trustPolicy, expectedTrustPolicyDigest}) {
  const envelope = validateRunnerPrivateNetworkEnvelope(value);
  const policy = canonicalRunnerPrivateNetworkTrustPolicy(trustPolicy);
  if (computeRunnerPrivateNetworkPlanDigest(plan) !== expectedPlanDigest || computeRunnerPrivateNetworkAuthorityDigest(authority) !== expectedAuthorityDigest || computeRunnerPrivateNetworkTrustPolicyDigest(policy) !== expectedTrustPolicyDigest) fail('runner-private-network.anchor-mismatch');
  validatePlanAgainstRunnerPrivateNetworkAuthority(plan, authority);
  if (!same(envelope.authority, authority)) fail('runner-private-network.authority-mismatch');
  const expectedSubject = runnerPrivateNetworkSubject(authority, envelope.observation);
  const attestation = envelope.attestation;
  if (attestation?.version !== VERSION || attestation?.format !== ATTESTATION_FORMAT || !same(attestation.subject, expectedSubject) || attestation.signer?.role !== ROLE || attestation.signer?.algorithm !== 'ed25519' || attestation.signature?.encoding !== 'base64url') fail('runner-private-network.attestation-invalid');
  const key = policy.keys.find((row) => row.keyId === attestation.signer.keyId && row.status === 'active');
  if (key === undefined || !same(attestation.signer.trustPolicy, {id: policy.id, generation: policy.generation, digest: expectedTrustPolicyDigest})) fail('runner-private-network.key-unauthorized');
  const signature = Buffer.from(attestation.signature.value, 'base64url');
  if (signature.length !== 64 || signature.toString('base64url') !== attestation.signature.value || !verify(null, runnerPrivateNetworkSignaturePreimage(attestation), publicKeyFromRecord(key.publicKey).publicKey, signature)) fail('runner-private-network.signature-invalid');
  verifyEvidenceRunArtifact(envelope.observation.evidenceArtifact);
  const artifact = envelope.observation.evidenceArtifact;
  return Object.freeze({valid: true, classification: artifact.checks[0].classification, authorityDigest: expectedAuthorityDigest, planDigest: expectedPlanDigest, observationDigest: envelope.observation.integrity.digest, evidenceArtifactDigest: artifact.integrity.digest, cleanupConfirmed: envelope.observation.cleanup.state === 'confirmed'});
}
