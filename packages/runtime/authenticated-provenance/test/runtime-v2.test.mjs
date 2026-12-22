/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import test from 'node:test';

import {
  keyIdFromPublicKey,
  publicKeyRecordFromKey,
} from '../src/index.mjs';
import {
  computeExternalRuntimeTrustPolicyDigest,
  createExternalRuntimeAttestation,
  verifyExternalRuntimeAttestation,
} from '../src/runtime-v2.mjs';

const sha = (character) => `sha256:${character.repeat(64)}`;

test('runtime v2 uses a distinct policy format and external-runtime-runner role', () => {
  const {privateKey, publicKey} = generateKeyPairSync('ed25519');
  const keyId = keyIdFromPublicKey(publicKey);
  const policy = {
    version: '2', format: 'proof-carrying-workflows.external-runtime-runner-trust-policy', id: 'runtime-policy', generation: 1,
    keys: [{keyId, algorithm: 'ed25519', publicKey: publicKeyRecordFromKey(publicKey), roles: ['external-runtime-runner'], status: 'active'}],
  };
  const expectedTrustPolicyDigest = computeExternalRuntimeTrustPolicyDigest(policy);
  const subject = {
    version: '2', format: 'proof-carrying-workflows.external-runtime-subject',
    authorityDigest: sha('1'), fullPlanDigest: sha('2'), evidenceArtifactDigest: sha('3'), observationDigest: sha('4'),
    candidate: {baselineSnapshot: 'snapshot:before', resultSnapshot: 'snapshot:after'}, evidenceRecordSetDigest: sha('5'),
    challenge: 'challenge:runtime-v2-000001', runtimeTrustPolicy: {id: policy.id, generation: 1, digest: expectedTrustPolicyDigest},
  };
  const attestation = createExternalRuntimeAttestation({version: '2', subject, trustPolicy: policy, expectedTrustPolicyDigest, privateKey});
  assert.equal(attestation.signer.role, 'external-runtime-runner');
  assert.equal(verifyExternalRuntimeAttestation(attestation, {expectedSubject: subject, trustPolicy: policy, expectedTrustPolicyDigest}).signatureValid, true);
  assert.throws(() => computeExternalRuntimeTrustPolicyDigest({...policy, version: '1'}));
  const evidenceOnly = structuredClone(policy); evidenceOnly.keys[0].roles = ['evidence-runner'];
  assert.throws(() => computeExternalRuntimeTrustPolicyDigest(evidenceOnly));
});
