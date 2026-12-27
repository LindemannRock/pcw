/** @copyright Copyright (c) 2026 LindemannRock */
import {
  evidenceRecordsFromArtifact,
  verifyEvidenceRunArtifact,
} from '@lindemannrock/pcw-evidence/verification';
import {canonicalize} from '@lindemannrock/pcw-kernel';
import {evidenceRecordSetDigest} from '@lindemannrock/pcw-linked-proof';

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
