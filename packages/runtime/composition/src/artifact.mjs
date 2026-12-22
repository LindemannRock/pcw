/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';

import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';

import {ARTIFACT_FORMAT, ARTIFACT_PREIMAGE_FORMAT, VERSION} from './constants.mjs';

export function artifactPreimage({capture, evaluationInput, evaluation}) {
  return canonicalize({
    version: VERSION,
    format: ARTIFACT_FORMAT,
    capture,
    evaluationInput,
    evaluation,
  });
}

export function artifactDigest(content) {
  return `sha256:${createHash('sha256').update(stableStringify(content), 'utf8').digest('hex')}`;
}

export function buildArtifact(content) {
  const preimage = artifactPreimage(content);
  return canonicalize({
    ...preimage,
    integrity: {
      algorithm: 'sha256',
      digest: artifactDigest(preimage),
      preimageFormat: ARTIFACT_PREIMAGE_FORMAT,
    },
  });
}
