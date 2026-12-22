/** @copyright Copyright (c) 2026 LindemannRock */
export const VERSION = '1';
export const ADOPTION_FORMAT = 'proof-carrying-workflows.craft-plugin-adoption';
export const REPORT_FORMAT = 'proof-carrying-workflows.craft-plugin-adoption-report';
export const DOMAIN_AUTHORITY_FORMAT = 'proof-carrying-workflows.craft-plugin-domain-authority';
export const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
export const SNAPSHOT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/u;
export const WORKFLOW_IDS = Object.freeze(['audit', 'documentation', 'localization', 'release']);
export const MAX_RECORD_BYTES = 8 * 1024 * 1024;
export const CANONICAL_RECORD_KINDS = Object.freeze([
  'audit-legacy',
  'audit-post-release',
  'audit-pre-release',
  'documentation-status',
  'documentation-source-inventory',
  'localization-status',
  'plan',
  'release-checklist',
  'todo',
]);

export const CRAFT_PLUGIN_PROFILE = Object.freeze({
  displayName: 'Craft plugin work',
  format: 'proof-carrying-workflows.profile',
  id: 'craft-plugin',
  version: '1',
  workflows: Object.freeze([
    Object.freeze({displayName: 'Code audit', id: 'audit'}),
    Object.freeze({displayName: 'Documentation', id: 'documentation'}),
    Object.freeze({displayName: 'Localization', id: 'localization'}),
    Object.freeze({displayName: 'Release', id: 'release'}),
  ]),
});
