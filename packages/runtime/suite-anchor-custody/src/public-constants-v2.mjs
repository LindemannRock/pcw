/** @copyright Copyright (c) 2026 LindemannRock */
export const PUBLIC_VERSION = '2';
export const PUBLICATION_FORMAT = 'proof-carrying-workflows.suite-public-anchor-publication';
export const PUBLICATION_CONTENT_FORMAT = `${PUBLICATION_FORMAT}-content`;
export const ANCHOR_CONTENT_FORMAT = 'proof-carrying-workflows.suite-public-checkpoint-anchor-reference-content';
export const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
export const TREE_ALGORITHM = 'pcw-rfc6962-sha256-v1';
export const MAX_TARGET_TREE_SIZE = 1_000_000;
