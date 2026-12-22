/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize} from '@proof-carrying-workflows/kernel';

import {
  AUTHORITY_PREIMAGE_FORMAT,
  BUNDLE_FORMAT,
  BUNDLE_PREIMAGE_FORMAT,
  VERSION,
} from './constants.mjs';
import {
  computeLinkedAuthorityDigest,
  validateLinkedAuthorityInput,
} from './authority.mjs';
import {bundleDigest} from './digests.mjs';
import {asLinkedProofError} from './errors.mjs';
import {requireExactRecord, requireValue} from './structure.mjs';
import {
  expectedLinkage,
  validateExpectedAuthorityDigest,
  verifyEmbeddedArtifacts,
  verifyLinkage,
  verifyLinkedProofBundle,
} from './verify.mjs';

/** Create a deterministic bundle linking already-produced portable artifacts. */
export function createLinkedProofBundle(request) {
  try {
    requireExactRecord(request, [
      'version',
      'authorization',
      'evidencePlan',
      'expectedAuthorityDigest',
      'evidenceArtifact',
      'evaluationArtifact',
    ], 'linked-proof.input-invalid');
    requireValue(request.version === VERSION, 'linked-proof.input-invalid');
    const expectedAuthorityDigest = validateExpectedAuthorityDigest(
      {expectedAuthorityDigest: request.expectedAuthorityDigest},
      'linked-proof.input-invalid',
    );
    const linkedAuthority = validateLinkedAuthorityInput({
      version: VERSION,
      authorization: request.authorization,
      evidencePlan: request.evidencePlan,
    }, 'linked-proof.input-invalid');
    const canonicalAuthority = linkedAuthority.authorization;
    requireValue(
      computeLinkedAuthorityDigest(linkedAuthority) === expectedAuthorityDigest,
      'linked-proof.authority-anchor-mismatch',
    );

    const verified = verifyEmbeddedArtifacts(
      request.evidenceArtifact,
      request.evaluationArtifact,
    );
    const content = {
      version: VERSION,
      format: BUNDLE_FORMAT,
      authority: {
        algorithm: 'sha256',
        authorization: canonicalAuthority,
        digest: expectedAuthorityDigest,
        evidencePlan: linkedAuthority.evidencePlan,
        preimageFormat: AUTHORITY_PREIMAGE_FORMAT,
      },
      evidenceArtifact: canonicalize(request.evidenceArtifact),
      evaluationArtifact: canonicalize(request.evaluationArtifact),
    };
    verifyLinkage(content, canonicalAuthority, linkedAuthority.evidencePlan, verified);
    content.linkage = expectedLinkage(content, expectedAuthorityDigest, verified);
    const bundle = canonicalize({
      ...content,
      integrity: {
        algorithm: 'sha256',
        digest: bundleDigest(content),
        preimageFormat: BUNDLE_PREIMAGE_FORMAT,
      },
    });
    verifyLinkedProofBundle(bundle, {expectedAuthorityDigest});
    return bundle;
  } catch (error) {
    throw asLinkedProofError(error, 'linked-proof.input-invalid');
  }
}
