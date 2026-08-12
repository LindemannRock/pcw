import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {access, chmod, mkdtemp, realpath, rm, writeFile} from 'node:fs/promises';
import {delimiter, join, resolve} from 'node:path';
import test from 'node:test';

import {runInjectedRemoteAnchorCustodyScenario} from '../src/scenario.mjs';

async function executable(name) {
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    const candidate = resolve(directory, name);
    try {
      await access(candidate);
      if (await realpath(candidate) === candidate) return candidate;
    } catch {}
  }
  throw new Error(`${name} unavailable`);
}

test('deletes injected provider and exportable key state before offline verification', async () => {
  const parent = await realpath(await mkdtemp('/tmp/pcw-remote-custody.'));
  try {
    const helperExecutable = join(parent, 'helper');
    const bytes = Buffer.from('#!/bin/sh\nexit 99\n');
    await writeFile(helperExecutable, bytes, {mode: 0o700});
    await chmod(helperExecutable, 0o700);
    const result = await runInjectedRemoteAnchorCustodyScenario({
      helperExecutable,
      expectedHelperDigest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
      ghExecutable: await executable('true'),
    });
    assert.equal(result.expectedHeadMatched, true);
    assert.equal(result.fullPolicyRetained, true);
    assert.equal(result.keyDeletedBeforeOfflineVerification, true);
    assert.equal(result.providerDeletedBeforeOfflineVerification, true);
    assert.equal(result.realKeychainAccessed, false);
    assert.equal(result.realGitHubAccessed, false);
    assert.equal(result.pilotQualification, false);
    assert.equal(result.keyCustody, 'exportable-key-injected-simulation');
    assert.equal(result.protectionState, 'unavailable');
    assert.equal(result.rollbackResistance, 'not-asserted');
  } finally {
    await rm(parent, {recursive: true});
  }
});
