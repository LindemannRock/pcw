/** @copyright Copyright (c) 2026 LindemannRock */
import {createPublicKey, KeyObject, sign} from 'node:crypto';
import {canonicalize} from '@proof-carrying-workflows/kernel';
import {keyIdFromPublicKey, publicKeyRecordFromKey} from '@proof-carrying-workflows/authenticated-provenance/keys';

import {ATTESTATION_FORMAT, ROLE, VERSION} from './constants.mjs';
import {canonicalRunnerPrivateNetworkTrustPolicy, computeRunnerPrivateNetworkTrustPolicyDigest, runnerPrivateNetworkSubject} from './contracts.mjs';
import {fail} from './errors.mjs';
import {runnerPrivateNetworkSignaturePreimage} from './signature.mjs';

export function createRunnerPrivateNetworkAttestation({authority, observation, trustPolicy, expectedTrustPolicyDigest, privateKey}) {
  const policy = canonicalRunnerPrivateNetworkTrustPolicy(trustPolicy);
  if (computeRunnerPrivateNetworkTrustPolicyDigest(policy) !== expectedTrustPolicyDigest || !(privateKey instanceof KeyObject) || privateKey.type !== 'private' || privateKey.asymmetricKeyType !== 'ed25519') fail('runner-private-network.signing-invalid');
  const publicKey = createPublicKey(privateKey); const keyId = keyIdFromPublicKey(publicKey);
  const key = policy.keys.find((row) => row.keyId === keyId && row.status === 'active');
  if (key === undefined || publicKeyRecordFromKey(publicKey).value !== key.publicKey.value) fail('runner-private-network.key-unauthorized');
  const subject = runnerPrivateNetworkSubject(authority, observation);
  if (subject.runtimeTrustPolicy.id !== policy.id || subject.runtimeTrustPolicy.generation !== policy.generation || subject.runtimeTrustPolicy.digest !== expectedTrustPolicyDigest) fail('runner-private-network.policy-anchor-mismatch');
  const unsigned = canonicalize({version: VERSION, format: ATTESTATION_FORMAT, subject, signer: {keyId, role: ROLE, algorithm: 'ed25519', trustPolicy: subject.runtimeTrustPolicy}, signature: {encoding: 'base64url', value: ''}});
  return canonicalize({...unsigned, signature: {encoding: 'base64url', value: sign(null, runnerPrivateNetworkSignaturePreimage(unsigned), privateKey).toString('base64url')}});
}
