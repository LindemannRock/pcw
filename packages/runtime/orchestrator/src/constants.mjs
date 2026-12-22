/** @copyright Copyright (c) 2026 LindemannRock */
export const VERSION = '1';
export const PROFILE_FORMAT = 'proof-carrying-workflows.profile';
export const AUTHORITY_FORMAT = 'proof-carrying-workflows.run-authority';
export const EVENT_FORMAT = 'proof-carrying-workflows.run-event';
export const OBJECT_FORMAT = 'proof-carrying-workflows.stored-object';
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
export const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
export const SNAPSHOT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/u;
export const STATES = Object.freeze([
  'externally-authorized',
  'in-progress',
  'awaiting-validation',
  'validated',
  'validation-rejected',
  'interrupted',
]);
export const EVENT_TYPES = Object.freeze(['authorized', 'began', 'submitted', 'validated', 'interrupted']);
export const MAX_INPUT_BYTES = 8 * 1024 * 1024;
export const MAX_REASON_LENGTH = 500;
