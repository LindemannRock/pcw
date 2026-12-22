#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */

import {failureEnvelope, parseNamedArguments, readJson, writeJson} from './cli-support.mjs';
import {AuthenticatedProvenanceError} from './errors.mjs';
import {verifyLinkedProofWithEvidenceAttestation} from './verify.mjs';

async function main() {
  try {
    const names = [
      'bundle',
      'attestation',
      'trust-policy',
      'expected-linked-authority-digest',
      'expected-trust-policy-digest',
    ];
    const values = parseNamedArguments(process.argv.slice(2), names);
    if (Object.keys(values).length !== names.length) {
      throw new AuthenticatedProvenanceError('authenticated-provenance.input-invalid');
    }
    writeJson(verifyLinkedProofWithEvidenceAttestation({
      linkedProofBundle: await readJson(values.bundle),
      evidenceAttestation: await readJson(values.attestation),
    }, {
      expectedLinkedAuthorityDigest: values['expected-linked-authority-digest'],
      trustPolicy: await readJson(values['trust-policy']),
      expectedTrustPolicyDigest: values['expected-trust-policy-digest'],
    }));
    process.exitCode = 0;
  } catch (error) {
    writeJson(failureEnvelope(error));
    process.exitCode = 2;
  }
}

await main();
