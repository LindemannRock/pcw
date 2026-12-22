/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';

import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';

export function digestValue(value) {
  return `sha256:${createHash('sha256').update(stableStringify(canonicalize(value)), 'utf8').digest('hex')}`;
}

export function digestBytes(value) {
  return `sha256:${createHash('sha256').update(value).digest('hex')}`;
}
