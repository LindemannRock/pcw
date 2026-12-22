/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';
import {stableStringify} from '@proof-carrying-workflows/kernel';

export function digestBytes(bytes) {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

export function digestRecord(record) {
  return digestBytes(Buffer.from(stableStringify(record), 'utf8'));
}
