/** @copyright Copyright (c) 2026 LindemannRock */
import {
  ContractValidationError,
  validateEvaluationInput,
} from '@proof-carrying-workflows/kernel';

import {DIGEST_PATTERN, ID_PATTERN, VERSION} from './constants.mjs';
import {authorityDigest, canonicalAuthorization} from './digests.mjs';
import {asLinkedProofError, LinkedProofError} from './errors.mjs';
import {canonicalEqual, requireExactRecord, requireValue} from './structure.mjs';

export function validateEvidencePlanSummary(evidencePlan, code) {
  requireExactRecord(evidencePlan, ['id', 'fullPlanDigest'], code);
  requireValue(
    ID_PATTERN.test(evidencePlan.id) && DIGEST_PATTERN.test(evidencePlan.fullPlanDigest),
    code,
  );
  return evidencePlan;
}

export function validateCanonicalAuthorization(authorization, code) {
  const canonical = canonicalAuthorization(authorization);
  requireValue(canonicalEqual(authorization, canonical), code);
  try {
    validateEvaluationInput({
      authorization: canonical,
      changeSet: {
        version: VERSION,
        baselineSnapshot: canonical.baselineSnapshot,
        resultSnapshot: canonical.baselineSnapshot,
        changes: [],
        evidence: [],
      },
      claims: {version: VERSION, claims: []},
      repositoryState: {
        version: VERSION,
        baselineSnapshot: canonical.baselineSnapshot,
        resultSnapshot: canonical.baselineSnapshot,
      },
    });
  } catch (error) {
    if (error instanceof ContractValidationError) throw new LinkedProofError(code);
    throw error;
  }
  return canonical;
}

export function validateLinkedAuthorityInput(input, code) {
  requireExactRecord(input, ['version', 'authorization', 'evidencePlan'], code);
  requireValue(input.version === VERSION, code);
  const authorization = canonicalAuthorization(input.authorization);
  validateCanonicalAuthorization(authorization, code);
  const evidencePlan = validateEvidencePlanSummary(input.evidencePlan, code);
  return {authorization, evidencePlan: {...evidencePlan}, version: VERSION};
}

/** Compute the composite digest retained by the external authority channel. */
export function computeLinkedAuthorityDigest(input) {
  try {
    const normalized = validateLinkedAuthorityInput(input, 'linked-proof.input-invalid');
    return authorityDigest(normalized.authorization, normalized.evidencePlan);
  } catch (error) {
    throw asLinkedProofError(error, 'linked-proof.input-invalid');
  }
}
