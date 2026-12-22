/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';

import {
  canonicalize,
  compareStrings,
  stableStringify,
} from '@proof-carrying-workflows/kernel';

import {
  AUTHORITY_PREIMAGE_FORMAT,
  BUNDLE_FORMAT,
  BUNDLE_PREIMAGE_FORMAT,
  EVIDENCE_RECORD_SET_PREIMAGE_FORMAT,
  VERSION,
} from './constants.mjs';

export function digestValue(value) {
  return `sha256:${createHash('sha256').update(stableStringify(value), 'utf8').digest('hex')}`;
}

function compareSelectors(left, right) {
  return compareStrings(left.kind, right.kind) || compareStrings(left.value, right.value);
}

export function canonicalAuthorization(authorization) {
  if (authorization === null || typeof authorization !== 'object' || Array.isArray(authorization)) {
    return authorization;
  }
  return canonicalize({
    ...authorization,
    allowedActions: Array.isArray(authorization.allowedActions)
      ? [...authorization.allowedActions].sort(compareStrings)
      : authorization.allowedActions,
    allowedPathSelectors: Array.isArray(authorization.allowedPathSelectors)
      ? authorization.allowedPathSelectors.map((selector) => canonicalize(selector)).sort(compareSelectors)
      : authorization.allowedPathSelectors,
    deniedPathSelectors: Array.isArray(authorization.deniedPathSelectors)
      ? authorization.deniedPathSelectors.map((selector) => canonicalize(selector)).sort(compareSelectors)
      : authorization.deniedPathSelectors,
    requiredEvidence: Array.isArray(authorization.requiredEvidence)
      ? [...authorization.requiredEvidence].sort(compareStrings)
      : authorization.requiredEvidence,
  });
}

export function authorityPreimage(authorization, evidencePlan) {
  return canonicalize({
    authorization: canonicalAuthorization(authorization),
    evidencePlan: canonicalize(evidencePlan),
    format: AUTHORITY_PREIMAGE_FORMAT,
    version: VERSION,
  });
}

export function authorityDigest(authorization, evidencePlan) {
  return digestValue(authorityPreimage(authorization, evidencePlan));
}

export function evidenceRecordSetPreimage(records) {
  return canonicalize({
    format: EVIDENCE_RECORD_SET_PREIMAGE_FORMAT,
    records,
    version: VERSION,
  });
}

export function evidenceRecordSetDigest(records) {
  return digestValue(evidenceRecordSetPreimage(records));
}

export function bundlePreimage(bundle) {
  return canonicalize({
    authority: bundle.authority,
    evaluationArtifact: bundle.evaluationArtifact,
    evidenceArtifact: bundle.evidenceArtifact,
    format: BUNDLE_FORMAT,
    linkage: bundle.linkage,
    version: VERSION,
  });
}

export function bundleDigest(bundle) {
  return digestValue(bundlePreimage(bundle));
}
