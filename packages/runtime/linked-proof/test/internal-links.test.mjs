/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {access, readFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import test from 'node:test';

const packageRoot = new URL('../', import.meta.url);

test('relative Markdown links resolve within the package', async () => {
  for (const name of ['README.md', 'contract.md']) {
    const file = new URL(name, packageRoot);
    const source = await readFile(file, 'utf8');
    for (const match of source.matchAll(/\[[^\]]+\]\((?![a-z]+:|#)([^)]+)\)/giu)) {
      await assert.doesNotReject(access(resolve(dirname(file.pathname), match[1])));
    }
  }
});
