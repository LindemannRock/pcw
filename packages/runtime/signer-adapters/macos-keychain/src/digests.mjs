/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';

export function digestBytes(bytes) {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}
