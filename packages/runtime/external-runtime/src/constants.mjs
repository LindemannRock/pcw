/** @copyright Copyright (c) 2026 LindemannRock */
export const VERSION = '2';
export const PLAN_FORMAT = 'proof-carrying-workflows.external-runtime-plan';
export const AUTHORITY_FORMAT = 'proof-carrying-workflows.external-runtime-authority';
export const AUTHORITY_CONTENT_FORMAT = `${AUTHORITY_FORMAT}-content`;
export const OBSERVATION_FORMAT = 'proof-carrying-workflows.external-runtime-observation';
export const OBSERVATION_CONTENT_FORMAT = `${OBSERVATION_FORMAT}-content`;
export const ENVELOPE_FORMAT = 'proof-carrying-workflows.external-runtime-evidence-envelope';
export const ENVELOPE_CONTENT_FORMAT = `${ENVELOPE_FORMAT}-content`;
export const JOURNAL_FORMAT = 'proof-carrying-workflows.external-runtime-journal-event';
export const JOURNAL_CONTENT_FORMAT = `${JOURNAL_FORMAT}-content`;
export const SENTINEL_FORMAT = 'proof-carrying-workflows.external-runtime-sentinel';
export const SUBJECT_FORMAT = 'proof-carrying-workflows.external-runtime-subject';
export const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
export const CHALLENGE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/u;
export const SNAPSHOT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/u;
export const CONTENT_ID_PATTERN = /^sha256:[0-9a-f]{64}$/u;
export const RESOURCE_KINDS = Object.freeze(['container', 'network', 'volume', 'scratch', 'temp-config']);
export const CREDENTIAL_NAME_PATTERN = /(?:^|_)(?:API_KEY|APIKEY|TOKEN|PASSWORD|PASSWD|SECRET|CREDENTIAL|CREDENTIALS|PRIVATE_KEY|PRIVATEKEY|ACCESS_KEY|ACCESSKEY|AUTHORIZATION|COOKIE)(?:_|$)/iu;
export const LIMITS = Object.freeze({
  maxChecks: 64,
  maxArguments: 256,
  maxString: 4096,
  maxEnvironment: 128,
  maxMounts: 128,
  maxInputs: 256,
  maxCpuMillis: 64_000,
  maxMemoryBytes: 68_719_476_736,
  maxPids: 4096,
  maxTimeoutMilliseconds: 300_000,
  maxOutputBytes: 67_108_864,
});
