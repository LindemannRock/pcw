/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';

import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';

export function sha256Digest(value) {
  return `sha256:${createHash('sha256').update(value).digest('hex')}`;
}

export function digestValue(value) {
  return sha256Digest(Buffer.from(stableStringify(canonicalize(value)), 'utf8'));
}
