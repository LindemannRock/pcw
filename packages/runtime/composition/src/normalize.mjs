/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize, compareStrings} from '@proof-carrying-workflows/kernel';

import {compareChanges, compareSelectors} from './structure.mjs';

function copySelector(selector) {
  if (selector === null || typeof selector !== 'object' || Array.isArray(selector)) {
    return selector;
  }
  return {kind: selector.kind, value: selector.value, ...unknownFields(selector, ['kind', 'value'])};
}

function unknownFields(record, known) {
  return Object.fromEntries(Object.entries(record).filter(([key]) => !known.includes(key)));
}

function normalizeAuthorization(authorization) {
  if (authorization === null || typeof authorization !== 'object' || Array.isArray(authorization)) {
    return authorization;
  }

  return canonicalize({
    ...authorization,
    allowedActions: Array.isArray(authorization.allowedActions)
      ? [...authorization.allowedActions].sort(compareStrings)
      : authorization.allowedActions,
    allowedPathSelectors: Array.isArray(authorization.allowedPathSelectors)
      ? authorization.allowedPathSelectors.map(copySelector).sort(compareSelectors)
      : authorization.allowedPathSelectors,
    deniedPathSelectors: Array.isArray(authorization.deniedPathSelectors)
      ? authorization.deniedPathSelectors.map(copySelector).sort(compareSelectors)
      : authorization.deniedPathSelectors,
    requiredEvidence: Array.isArray(authorization.requiredEvidence)
      ? [...authorization.requiredEvidence].sort(compareStrings)
      : authorization.requiredEvidence,
  });
}

function normalizeEvidence(records) {
  if (!Array.isArray(records)) return records;
  return records
    .map((record) => canonicalize(record))
    .sort((left, right) => compareStrings(left?.id, right?.id));
}

function normalizeClaims(claims) {
  if (claims === null || typeof claims !== 'object' || Array.isArray(claims)) return claims;
  return canonicalize({
    ...claims,
    claims: Array.isArray(claims.claims)
      ? claims.claims
          .map((claim) => {
            if (claim === null || typeof claim !== 'object' || Array.isArray(claim)) return claim;
            return {
              ...claim,
              pathDependencySelectors: Array.isArray(claim.pathDependencySelectors)
                ? claim.pathDependencySelectors.map(copySelector).sort(compareSelectors)
                : claim.pathDependencySelectors,
            };
          })
          .sort((left, right) => compareStrings(left?.id, right?.id))
      : claims.claims,
  });
}

export function normalizeEvaluationInput(capture, authorization, evidenceRecords, claims) {
  return canonicalize({
    repositoryState: capture.repositoryState,
    authorization: normalizeAuthorization(authorization),
    changeSet: {
      ...capture.changeSet,
      changes: Array.isArray(capture.changeSet?.changes)
        ? [...capture.changeSet.changes].sort(compareChanges)
        : capture.changeSet?.changes,
      evidence: normalizeEvidence(evidenceRecords),
    },
    claims: normalizeClaims(claims),
  });
}
