/** @copyright Copyright (c) 2026 LindemannRock */
export const VERSION = '1';
export const POLICY_FORMAT = 'proof-carrying-workflows.craft-plugin-suite-policy';
export const PROPOSAL_FORMAT = 'proof-carrying-workflows.craft-plugin-suite-proposal';
export const ASSERTION_FORMAT = 'proof-carrying-workflows.craft-plugin-current-assertion';
export const COMPARISON_FORMAT = 'proof-carrying-workflows.craft-plugin-record-comparison';
export const DOMAIN_RESULT_REFERENCE_FORMAT = 'proof-carrying-workflows.craft-plugin-domain-result-reference';
export const CLAIM_ID = 'current';
export const WORKFLOW_IDS = Object.freeze(['audit', 'documentation', 'localization', 'release']);
export const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

export const CRAFT_SUITE_POLICY = Object.freeze({
  format: POLICY_FORMAT,
  version: VERSION,
  currentClaimAuthority: Object.freeze({
    minimumCompletionIntent: 'package-change-set',
    acceptedCompletionIntents: Object.freeze(['package-change-set', 'checkpoint']),
  }),
  workflows: Object.freeze([
    Object.freeze({
      workflowId: 'audit',
      claimId: CLAIM_ID,
      selectorFamilies: Object.freeze(['productSource']),
      recordRoles: Object.freeze(['applicable-audit', 'legacy-audit-when-required', 'conditional-workflow-records']),
    }),
    Object.freeze({
      workflowId: 'documentation',
      claimId: CLAIM_ID,
      selectorFamilies: Object.freeze(['documentation', 'productSource']),
      recordRoles: Object.freeze(['documentation-source-inventory', 'documentation-status', 'conditional-workflow-records']),
    }),
    Object.freeze({
      workflowId: 'localization',
      claimId: CLAIM_ID,
      selectorFamilies: Object.freeze(['localizationResources', 'productSource']),
      recordRoles: Object.freeze(['localization-status', 'conditional-workflow-records']),
    }),
    Object.freeze({
      workflowId: 'release',
      claimId: CLAIM_ID,
      selectorFamilies: Object.freeze(['documentation', 'localizationResources', 'productSource', 'publicMetadata']),
      recordRoles: Object.freeze(['release-checklist', 'conditional-workflow-records']),
    }),
  ]),
});
