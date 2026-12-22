/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';

export function compareStrings(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort(compareStrings).map((key) => [key, canonical(value[key])]));
  }
  return value;
}

export function digestPortable(value) {
  return `sha256:${createHash('sha256').update(stablePortableStringify(value)).digest('hex')}`;
}

export function stablePortableStringify(value) {
  return JSON.stringify(canonical(value));
}

export function targetIdFor(composerPackage, craftHandle) {
  const digest = createHash('sha256')
    .update(JSON.stringify(['craft-plugin', composerPackage, craftHandle]))
    .digest('hex');
  return `craft-plugin:${digest}`;
}

export function conditionalRecordId(mappingId, path) {
  const digest = createHash('sha256')
    .update(JSON.stringify(['conditional-record', mappingId, path]))
    .digest('hex');
  return `craft-record:${digest}`;
}
