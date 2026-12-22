/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';
import {stableStringify} from '@proof-carrying-workflows/kernel';

export function digestBytes(value) {
  return `sha256:${createHash('sha256').update(value).digest('hex')}`;
}

export function digestValue(value) {
  return digestBytes(Buffer.from(stableStringify(value), 'utf8'));
}
