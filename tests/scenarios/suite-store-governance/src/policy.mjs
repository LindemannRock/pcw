/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';
import {digestRecord} from './digests.mjs';
import {SuiteGovernanceScenarioError} from './errors.mjs';

function freeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const entry of Object.values(value)) freeze(entry);
    Object.freeze(value);
  }
  return value;
}

const FIXED_POLICY = freeze(canonicalize({
  format: 'proof-carrying-workflows.suite-governance-scenario-policy',
  version: '1',
  id: 'pcw-historical-mechanics',
  targetId: 'pcw',
  assertionMeaning: 'scenario-historical-fixture-only',
  assertions: [
    {
      claimId: 'architecture-current',
      selectors: [
        {kind: 'glob', value: 'packages/**/package.json'},
        {kind: 'path', value: 'package.json'},
        {kind: 'path', value: 'product/architecture.md'},
        {kind: 'path', value: 'scripts/architecture-boundaries.test.mjs'},
      ],
    },
    {
      claimId: 'package-boundaries-current',
      selectors: [
        {kind: 'glob', value: 'packages/**/package.json'},
        {kind: 'path', value: 'package-lock.json'},
        {kind: 'path', value: 'package.json'},
        {kind: 'path', value: 'scripts/package-isolation.mjs'},
      ],
    },
    {
      claimId: 'test-baseline-current',
      selectors: [
        {kind: 'glob', value: 'packages/**/src/**'},
        {kind: 'glob', value: 'packages/**/test/**'},
        {kind: 'glob', value: 'scripts/*.test.mjs'},
        {kind: 'glob', value: 'validation/scenarios/**/src/**'},
        {kind: 'glob', value: 'validation/scenarios/**/test/**'},
      ],
    },
    {
      claimId: 'workflow-catalog-current',
      selectors: [
        {kind: 'glob', value: 'specifications/**'},
        {kind: 'path', value: 'specifications/catalog.json'},
      ],
    },
  ],
}));

export function getSelfGovernanceScenarioPolicy() {
  return FIXED_POLICY;
}

export function computeSelfGovernanceScenarioPolicyDigest(value = FIXED_POLICY) {
  return digestRecord(validateSelfGovernanceScenarioPolicy(value));
}

export function validateSelfGovernanceScenarioPolicy(value) {
  if (stableStringify(value) !== stableStringify(FIXED_POLICY)) {
    throw new SuiteGovernanceScenarioError('scenario.policy-substituted');
  }
  return FIXED_POLICY;
}

export function historicalExpectations() {
  return FIXED_POLICY.assertions.map(({claimId}) => ({
    targetId: FIXED_POLICY.targetId,
    workflowId: 'scenario-governance',
    claimId,
  }));
}
