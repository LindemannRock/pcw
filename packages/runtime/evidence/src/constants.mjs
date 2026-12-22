/** @copyright Copyright (c) 2026 LindemannRock */
export const VERSION = '1';
export const ARTIFACT_FORMAT = 'proof-carrying-workflows.git-evidence-run';
export const ARTIFACT_PREIMAGE_FORMAT = 'proof-carrying-workflows.git-evidence-run-content';
export const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
export const SNAPSHOT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/u;

export const PLAN_LIMITS = Object.freeze({
  maxArguments: 256,
  maxArgumentLength: 4096,
  maxChecks: 64,
  maxEnvironmentEntries: 128,
  maxEnvironmentKeyLength: 128,
  maxEnvironmentValueLength: 8192,
  maxExecutableBytes: 256 * 1024 * 1024,
  maxOutputBytes: 64 * 1024 * 1024,
  maxPathLength: 4096,
  maxTimeoutMilliseconds: 300_000,
});
