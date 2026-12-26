/** @copyright Copyright (c) 2026 LindemannRock */
import {generateKeyPairSync} from 'node:crypto';
import {join} from 'node:path';

import {
  keyIdFromPublicKey,
  publicKeyRecordFromKey,
} from '@proof-carrying-workflows/authenticated-provenance';
import {computeExternalRuntimeTrustPolicyDigest} from '@proof-carrying-workflows/authenticated-provenance/runtime-v2';
import {
  computeExternalRuntimeAuthorityDigest,
  computeExternalRuntimePlanDigest,
  deriveExternalRuntimeAuthority,
} from '@proof-carrying-workflows/external-runtime';
import {runExternalRuntime} from '@proof-carrying-workflows/external-runtime/supervisor';
import {verifyExternalRuntimeEvidenceEnvelope} from '@proof-carrying-workflows/external-runtime/verification';

import {FakeEngineAdapter} from './fake-engine.mjs';

function sha(character) { return `sha256:${character.repeat(64)}`; }

export function createFakeRuntimeFixture(temporaryRoot, options = {}) {
  const challenge = options.challenge ?? 'challenge:fake-runtime-000001';
  const {privateKey, publicKey} = generateKeyPairSync('ed25519');
  const keyId = keyIdFromPublicKey(publicKey);
  const runtimeTrustPolicy = {
    version: '2',
    format: 'proof-carrying-workflows.external-runtime-runner-trust-policy',
    id: 'fake-runtime-policy',
    generation: 1,
    keys: [{keyId, algorithm: 'ed25519', publicKey: publicKeyRecordFromKey(publicKey), roles: ['external-runtime-runner'], status: 'active'}],
  };
  const expectedRuntimeTrustPolicyDigest = computeExternalRuntimeTrustPolicyDigest(runtimeTrustPolicy);
  const plan = {
    version: '2', format: 'proof-carrying-workflows.external-runtime-plan', id: 'fake-runtime-plan', challenge,
    adapter: {id: 'fake-engine-adapter', version: '1.0.0', executablePath: join(temporaryRoot, 'fake-adapter'), contentDigest: sha('1')},
    launcher: {id: 'fake-launcher', version: '1.0.0', executablePath: join(temporaryRoot, 'fake-launcher'), contentDigest: sha('2')},
    engine: {id: 'fake-local-engine', version: '1.0.0', endpoint: 'local', contentDigest: sha('3')},
    platform: {os: 'linux', architecture: 'amd64'}, image: {contentId: sha('4')},
    candidate: {baselineSnapshot: 'snapshot:before', resultSnapshot: 'snapshot:result'},
    checks: [{
      id: 'quality',
      executable: {path: '/fake/bin/check', contentDigest: sha('8'), invocation: {mode: 'direct', interpreter: null}},
      toolchainIds: ['fake-tool'],
      arguments: ['--exact', 'private-argument'],
      environment: {LANG: 'C', FIXTURE_VALUE: 'private-value'},
      targetExit: 0,
    }],
    toolchain: [{id: 'fake-tool', contentDigest: sha('5')}],
    inputs: [{id: 'candidate-input', kind: 'candidate', sourcePath: join(temporaryRoot, 'candidate'), contentDigest: sha('6')}],
    mounts: [{id: 'candidate-mount', kind: 'candidate', inputId: 'candidate-input', sourcePath: join(temporaryRoot, 'candidate'), targetPath: '/workspace/candidate', readOnly: true, contentDigest: sha('6')}],
    network: {mode: 'none', publishedPorts: []},
    security: {user: 'non-root', noNewPrivileges: true, capabilities: 'drop-all', devices: [], secrets: [], hostSocket: false},
    resources: {cpuMillis: 1000, memoryBytes: 134217728, pids: 64, timeoutMilliseconds: 5000, outputBytes: 65536},
    cleanup: {ownership: 'runner-ephemeral-only', resourceKinds: ['container', 'scratch', 'temp-config'], zeroResidueRequired: true},
  };
  const expectedPlanDigest = computeExternalRuntimePlanDigest(plan);
  const authority = deriveExternalRuntimeAuthority(plan, {id: runtimeTrustPolicy.id, generation: runtimeTrustPolicy.generation, digest: expectedRuntimeTrustPolicyDigest});
  const expectedAuthorityDigest = computeExternalRuntimeAuthorityDigest(authority);
  const adapter = options.adapter ?? new FakeEngineAdapter(options);
  return {
    plan, authority, expectedPlanDigest, expectedAuthorityDigest,
    runtimeTrustPolicy, expectedRuntimeTrustPolicyDigest, privateKey, adapter,
    journalDirectory: join(temporaryRoot, 'journal'),
  };
}

export async function runFakeExternalRuntimeScenario(temporaryRoot, options = {}) {
  const fixture = createFakeRuntimeFixture(temporaryRoot, options);
  const result = await runExternalRuntime({...fixture, signal: null});
  const verification = result.status === 'completed'
    ? verifyExternalRuntimeEvidenceEnvelope(result.envelope, {
      authority: fixture.authority,
      expectedAuthorityDigest: fixture.expectedAuthorityDigest,
      expectedPlanDigest: fixture.expectedPlanDigest,
      runtimeTrustPolicy: fixture.runtimeTrustPolicy,
      expectedRuntimeTrustPolicyDigest: fixture.expectedRuntimeTrustPolicyDigest,
      plan: fixture.plan,
    })
    : null;
  return {fixture, result, verification};
}

export {FakeEngineAdapter};
