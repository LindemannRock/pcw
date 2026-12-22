#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */

import {failureEnvelope, parseNamedArguments, readJson, writeJson} from './cli-support.mjs';
import {createLinkedProofBundle} from './create.mjs';
import {LinkedProofError} from './errors.mjs';

async function main() {
  try {
    const values = parseNamedArguments(process.argv.slice(2), [
      'authorization',
      'evidence-plan',
      'expected-authority-digest',
      'evidence',
      'evaluation',
    ]);
    if (Object.keys(values).length !== 5) {
      throw new LinkedProofError('linked-proof.input-invalid');
    }
    const [authorization, evidencePlan, evidenceArtifact, evaluationArtifact] = await Promise.all([
      readJson(values.authorization),
      readJson(values['evidence-plan']),
      readJson(values.evidence),
      readJson(values.evaluation),
    ]);
    const bundle = createLinkedProofBundle({
      version: '1',
      authorization,
      evidencePlan,
      expectedAuthorityDigest: values['expected-authority-digest'],
      evidenceArtifact,
      evaluationArtifact,
    });
    writeJson(bundle);
    process.exitCode = bundle.linkage.evaluationDecision === 'accept' ? 0 : 1;
  } catch (error) {
    writeJson(failureEnvelope(error));
    process.exitCode = 2;
  }
}

await main();
