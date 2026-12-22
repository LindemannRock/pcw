/** @copyright Copyright (c) 2026 LindemannRock */
export const VERSION = '1';
export const EXECUTION_CONTRACT = 'local-posix-process-v1';
export const RESOLUTION_FORMAT = 'proof-carrying-workflows.craft-plugin-evidence-resolution';
export const PROPOSAL_FORMAT = 'proof-carrying-workflows.craft-plugin-evidence-proposal';
export const AUTHORITY_FORMAT = 'proof-carrying-workflows.craft-plugin-execution-authority';
export const BINDING_FORMAT = 'proof-carrying-workflows.craft-plugin-execution-binding';
export const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
export const SNAPSHOT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/u;
