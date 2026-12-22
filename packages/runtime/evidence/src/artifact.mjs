/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';

import {
  canonicalize,
  compareStrings,
  stableStringify,
} from '@proof-carrying-workflows/kernel';

import {ARTIFACT_FORMAT, ARTIFACT_PREIMAGE_FORMAT, VERSION} from './constants.mjs';
import {digestValue} from './plan.mjs';

export function artifactPreimage({plan, candidate, evidenceRecords, checks}) {
  return canonicalize({
    version: VERSION,
    format: ARTIFACT_FORMAT,
    plan,
    candidate,
    evidenceRecords,
    checks,
  });
}

export function artifactDigest(preimage) {
  return `sha256:${createHash('sha256').update(stableStringify(preimage), 'utf8').digest('hex')}`;
}

export function buildEvidenceArtifact(plan, capture, checkResults) {
  const resultSnapshot = capture.repositoryState.resultSnapshot;
  const evidenceRecords = checkResults
    .map(({id, classification}) => ({
      id,
      result: classification === 'pass' ? 'pass' : 'fail',
      resultSnapshot,
    }))
    .sort((left, right) => compareStrings(left.id, right.id));
  const planSummary = {
    version: VERSION,
    id: plan.id,
    authorizationId: plan.authorizationId,
    baselineSnapshot: plan.baselineSnapshot,
    checkIds: plan.checks.map(({id}) => id),
    fullPlanDigest: digestValue(plan),
  };
  const preimage = artifactPreimage({
    plan: planSummary,
    candidate: {repositoryState: capture.repositoryState},
    evidenceRecords,
    checks: checkResults,
  });
  return canonicalize({
    ...preimage,
    integrity: {
      algorithm: 'sha256',
      digest: artifactDigest(preimage),
      preimageFormat: ARTIFACT_PREIMAGE_FORMAT,
    },
  });
}
