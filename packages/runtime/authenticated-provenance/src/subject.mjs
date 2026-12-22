/** @copyright Copyright (c) 2026 LindemannRock */
import {
  evidenceRecordsFromArtifact,
  verifyEvidenceRunArtifact,
} from '@proof-carrying-workflows/evidence/verification';
import {canonicalize} from '@proof-carrying-workflows/kernel';
import {evidenceRecordSetDigest} from '@proof-carrying-workflows/linked-proof';

import {asAuthenticatedProvenanceError} from './errors.mjs';

export function subjectFromEvidence(evidenceArtifact, expectedLinkedAuthorityDigest) {
  try {
    const verified = verifyEvidenceRunArtifact(evidenceArtifact);
    return canonicalize({
      evidenceArtifactDigest: verified.artifactDigest,
      linkedAuthorityDigest: expectedLinkedAuthorityDigest,
      authorizationId: evidenceArtifact.plan.authorizationId,
      evidencePlan: {
        id: evidenceArtifact.plan.id,
        fullPlanDigest: evidenceArtifact.plan.fullPlanDigest,
      },
      repositoryState: evidenceArtifact.candidate.repositoryState,
      evidenceRecordSetDigest: evidenceRecordSetDigest(
        evidenceRecordsFromArtifact(evidenceArtifact),
      ),
    });
  } catch (error) {
    throw asAuthenticatedProvenanceError(
      error,
      'authenticated-provenance.evidence-invalid',
    );
  }
}
