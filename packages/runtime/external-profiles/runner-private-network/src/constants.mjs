/** @copyright Copyright (c) 2026 LindemannRock */
export const VERSION = '1';
export const PLAN_FORMAT = 'proof-carrying-workflows.runner-private-network-plan';
export const AUTHORITY_FORMAT = 'proof-carrying-workflows.runner-private-network-authority';
export const OBSERVATION_FORMAT = 'proof-carrying-workflows.runner-private-network-observation';
export const ENVELOPE_FORMAT = 'proof-carrying-workflows.runner-private-network-envelope';
export const POLICY_FORMAT = 'proof-carrying-workflows.runner-private-network-trust-policy';
export const SUBJECT_FORMAT = 'proof-carrying-workflows.runner-private-network-subject';
export const ATTESTATION_FORMAT = 'proof-carrying-workflows.runner-private-network-attestation';
export const ROLE = 'runner-private-network-runner';
export const DIGEST = /^sha256:[0-9a-f]{64}$/u;
export const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
export const SNAPSHOT = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/u;
export const CHALLENGE = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/u;
