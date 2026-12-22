/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  computeExternalRuntimeAuthorityDigest,
  computeExternalRuntimePlanDigest,
  deriveExternalRuntimeAuthority,
  validateExternalRuntimeAuthority,
  validateExternalRuntimePlan,
} from '../src/index.mjs';

const sha = (character) => `sha256:${character.repeat(64)}`;

function plan() {
  return {
    version: '2', format: 'proof-carrying-workflows.external-runtime-plan', id: 'contract-plan', challenge: 'challenge:contract-runtime-0001',
    adapter: {id: 'adapter', version: '1', executablePath: '/fixture/adapter', contentDigest: sha('1')},
    launcher: {id: 'launcher', version: '1', executablePath: '/fixture/launcher', contentDigest: sha('2')},
    engine: {id: 'engine', version: '1', endpoint: 'local', contentDigest: sha('3')},
    platform: {os: 'linux', architecture: 'amd64'}, image: {contentId: sha('4')},
    candidate: {baselineSnapshot: 'snapshot:before', resultSnapshot: 'snapshot:after'},
    checks: [{
      id: 'check',
      executable: {path: '/bin/check', contentDigest: sha('8'), invocation: {mode: 'direct', interpreter: null}},
      toolchainIds: ['tool'],
      arguments: [], environment: {LANG: 'C'}, targetExit: 0,
    }],
    toolchain: [{id: 'tool', contentDigest: sha('5')}],
    inputs: [{id: 'input', kind: 'candidate', sourcePath: '/fixture/input', contentDigest: sha('6')}],
    mounts: [{id: 'mount', kind: 'candidate', inputId: 'input', sourcePath: '/fixture/input', targetPath: '/workspace', readOnly: true, contentDigest: sha('6')}],
    network: {mode: 'none', publishedPorts: []},
    security: {user: 'non-root', noNewPrivileges: true, capabilities: 'drop-all', devices: [], secrets: [], hostSocket: false},
    resources: {cpuMillis: 1000, memoryBytes: 1024, pids: 8, timeoutMilliseconds: 1000, outputBytes: 1024},
    cleanup: {ownership: 'runner-ephemeral-only', resourceKinds: ['container'], zeroResidueRequired: true},
  };
}

test('v2 plan and authority contracts are separately anchored and reject v1', () => {
  const value = plan();
  assert.deepEqual(validateExternalRuntimePlan(value), value);
  const expectedPlanDigest = computeExternalRuntimePlanDigest(value);
  const policy = {id: 'runtime-policy', generation: 1, digest: sha('7')};
  const authority = deriveExternalRuntimeAuthority(value, policy);
  const expectedAuthorityDigest = computeExternalRuntimeAuthorityDigest(authority);
  assert.deepEqual(validateExternalRuntimeAuthority(authority, {
    expectedAuthorityDigest,
    expectedPlanDigest,
    expectedRuntimeTrustPolicyDigest: policy.digest,
  }), authority);
  assert.throws(() => validateExternalRuntimePlan({...value, version: '1'}));
  assert.throws(() => validateExternalRuntimeAuthority({...authority, version: '1'}, {
    expectedAuthorityDigest,
    expectedPlanDigest,
    expectedRuntimeTrustPolicyDigest: policy.digest,
  }));
});
