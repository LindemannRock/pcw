/** @copyright Copyright (c) 2026 LindemannRock */
export const VERSION = '2';
export const STORE_FORMAT = 'proof-carrying-workflows.suite-store';
export const EVENT_FORMAT = 'proof-carrying-workflows.suite-ledger-event';
export const TRANSITION_FORMAT = 'proof-carrying-workflows.suite-transition';
export const CLAIM_FORMAT = 'proof-carrying-workflows.suite-claim';
export const EXPECTATION_SET_FORMAT = 'proof-carrying-workflows.suite-expectation-set';
export const CHECKPOINT_FORMAT = 'proof-carrying-workflows.suite-checkpoint';
export const IMPORT_AUTHORITY_FORMAT = 'proof-carrying-workflows.orchestrator-v1-import-authority';
export const IMPORTED_RUN_FORMAT = 'proof-carrying-workflows.imported-orchestrator-v1-run';
export const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
export const SNAPSHOT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/u;
export const EVENT_TYPES = Object.freeze(['transition-registered', 'run-imported', 'claim-registered']);
export const EXPECTATION_STATUSES = Object.freeze(['current', 'stale', 'invalidated', 'indeterminate', 'missing']);
export const LAYOUT_ENTRIES = Object.freeze(['ledger', 'locks', 'manifest.json', 'objects', 'tmp']);
export const MAX_LEDGER_FILES = 1_000_000;
export const MAX_OBJECT_BYTES = 64 * 1024 * 1024;
