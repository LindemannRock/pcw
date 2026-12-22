#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */

import {failureEnvelope, parseNamedArguments, readJson, writeJson} from './cli-support.mjs';
import {LinkedProofError} from './errors.mjs';
import {verifyLinkedProofBundle} from './verify.mjs';

async function main() {
  try {
    const values = parseNamedArguments(process.argv.slice(2), [
      'bundle',
      'expected-authority-digest',
    ]);
    if (Object.keys(values).length !== 2) {
      throw new LinkedProofError('linked-proof.input-invalid');
    }
    writeJson(verifyLinkedProofBundle(await readJson(values.bundle), {
      expectedAuthorityDigest: values['expected-authority-digest'],
    }));
    process.exitCode = 0;
  } catch (error) {
    writeJson(failureEnvelope(error));
    process.exitCode = 2;
  }
}

await main();
