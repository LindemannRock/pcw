/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {access, readFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {test} from 'node:test';

const root = new URL('..', import.meta.url).pathname;

test('package Markdown links resolve within the package', async () => {
  const files = ['README.md', 'contract.md', 'key-lifecycle.md', 'threat-model.md'];
  for (const file of files) {
    const path = resolve(root, file);
    const source = await readFile(path, 'utf8');
    for (const match of source.matchAll(/\[[^\]]+\]\(([^)]+)\)/gu)) {
      const target = match[1];
      if (/^(?:https?:|#)/u.test(target)) continue;
      await assert.doesNotReject(() => access(resolve(dirname(path), target.split('#')[0])));
    }
  }
});
