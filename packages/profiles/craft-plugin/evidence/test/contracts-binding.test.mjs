/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {readdir} from 'node:fs/promises';
import test from 'node:test';

import {
  bindCraftEvidenceAuthority,
  materializeCraftEvidenceProposal,
  validateCraftEvidenceResolution,
} from '../src/index.mjs';

import {createContractFixture} from '../test-support/contract-fixture.mjs';

async function withFixture(callback) {
  const fixture = await createContractFixture();
  try { return await callback(fixture); } finally {
    await fixture.cleanup();
    assert.deepEqual(await readdir(fixture.root).catch(() => []), []);
  }
}

function bindingInput(fixture, overrides = {}) {
  return {
    proposal: fixture.proposal,
    plan: fixture.plan,
    ...fixture.anchors,
    trustPolicy: fixture.trustPolicy,
    ...overrides,
  };
}

test('resolution binds exact recipe order and argv', async () => withFixture(async (fixture) => {
  assert.deepEqual(
    validateCraftEvidenceResolution(fixture.resolution, fixture.config, fixture.domainAuthority),
    fixture.resolution,
  );
  const argv = structuredClone(fixture.resolution);
  argv.checks[0].arguments.push('--injected');
  assert.throws(
    () => validateCraftEvidenceResolution(argv, fixture.config, fixture.domainAuthority),
    {code: 'craft-evidence.execution-invalid'},
  );
}));

test('resolution rejects evidence-incompatible environment and runner limits', async () => withFixture(async (fixture) => {
  const environment = structuredClone(fixture.resolution);
  environment.checks[0].environment['INVALID-KEY'] = 'value';
  assert.throws(
    () => validateCraftEvidenceResolution(environment, fixture.config, fixture.domainAuthority),
    {code: 'craft-evidence.execution-invalid'},
  );
  const limits = structuredClone(fixture.resolution);
  limits.checks[0].timeoutMilliseconds = 0;
  assert.throws(
    () => validateCraftEvidenceResolution(limits, fixture.config, fixture.domainAuthority),
    {code: 'craft-evidence.execution-invalid'},
  );
}));

test('resolution rejects credential-shaped environment names but retains benign exact values', async () => withFixture(async (fixture) => {
  const credential = structuredClone(fixture.resolution);
  credential.checks[0].environment.DEPLOY_API_KEY = 'not-retained';
  assert.throws(
    () => validateCraftEvidenceResolution(credential, fixture.config, fixture.domainAuthority),
    {code: 'craft-evidence.execution-invalid'},
  );
  assert.equal(fixture.resolution.checks[0].environment.LANG, 'C');
}));

test('external binding accepts exact anchors and rejects raw-plan substitution', async () => withFixture(async (fixture) => {
  const bound = bindCraftEvidenceAuthority(bindingInput(fixture));
  assert.equal(bound.executionAuthorityDigest, fixture.anchors.expectedExecutionAuthorityDigest);
  assert.deepEqual(bound.executionAuthority.craft.domainAuthority, fixture.domainAuthority);

  const substitutedPlan = structuredClone(fixture.plan);
  substitutedPlan.checks[0].environment.EXTRA = 'substituted';
  assert.throws(
    () => bindCraftEvidenceAuthority(bindingInput(fixture, {plan: substitutedPlan})),
    {code: 'craft-evidence.binding-mismatch'},
  );
}));

test('external binding anchor input is exact and independently retained', async () => withFixture(async (fixture) => {
  assert.throws(() => bindCraftEvidenceAuthority({...bindingInput(fixture), untrusted: true}), {code: 'craft-evidence.input-invalid'});
  assert.throws(
    () => bindCraftEvidenceAuthority(bindingInput(fixture, {expectedExecutionAuthorityDigest: `sha256:${'f'.repeat(64)}`})),
    {code: 'craft-evidence.binding-mismatch'},
  );
}));

test('invalid raw plans cannot be materialized even when proposal inputs remain unchanged', async () => withFixture(async (fixture) => {
  const invalidResolution = structuredClone(fixture.resolution);
  invalidResolution.checks[0].workingDirectory = '../escape';
  assert.throws(() => materializeCraftEvidenceProposal({
    resolution: invalidResolution,
    profile: fixture.profile,
    adoptionConfig: fixture.config,
    adoptionReport: fixture.report,
    domainAuthority: fixture.domainAuthority,
    orchestration: fixture.proposal.orchestration,
    authorization: fixture.proposal.kernel.authorization,
    claims: fixture.proposal.kernel.claims,
    planId: fixture.proposal.plan.id,
    runnerTrustPolicy: fixture.proposal.runnerTrustPolicy,
  }), {code: 'craft-evidence.execution-invalid'});
}));
