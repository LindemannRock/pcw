/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize} from '@proof-carrying-workflows/kernel';
import {canonicalSuitePublicCheckpointAnchorRecord} from '@proof-carrying-workflows/suite-checkpoint-anchor/public-verification-v2';

import {digestValue} from './digests.mjs';
import {asSuiteAnchorCustodyError} from './errors.mjs';
import {
  ANCHOR_CONTENT_FORMAT,
  DIGEST_PATTERN,
  ID_PATTERN,
  MAX_TARGET_TREE_SIZE,
  PUBLICATION_CONTENT_FORMAT,
  PUBLICATION_FORMAT,
  PUBLIC_VERSION,
  TREE_ALGORITHM,
} from './public-constants-v2.mjs';
import {canonicalEqual, requireExactRecord, requireValue} from './structure.mjs';

function digest(value, code) {
  requireValue(typeof value === 'string' && DIGEST_PATTERN.test(value), code);
}

function policyReference(value, code) {
  requireExactRecord(value, ['id', 'generation', 'digest'], code);
  requireValue(
    typeof value.id === 'string' && ID_PATTERN.test(value.id) &&
    Number.isSafeInteger(value.generation) && value.generation > 0,
    code,
  );
  digest(value.digest, code);
  return canonicalize(value);
}

function checkpointCommitment(value, code) {
  requireExactRecord(value, ['checkpointDigest', 'targetTree'], code);
  digest(value.checkpointDigest, code);
  requireExactRecord(value.targetTree, ['algorithm', 'treeSize', 'rootDigest'], code);
  requireValue(
    value.targetTree.algorithm === TREE_ALGORITHM &&
    Number.isSafeInteger(value.targetTree.treeSize) && value.targetTree.treeSize >= 0 &&
    value.targetTree.treeSize <= MAX_TARGET_TREE_SIZE,
    code,
  );
  digest(value.targetTree.rootDigest, code);
  return canonicalize(value);
}

export function computeSuitePublicCheckpointAnchorDigest(anchor) {
  let canonical;
  try {
    canonical = canonicalSuitePublicCheckpointAnchorRecord(anchor);
  } catch {
    throw asSuiteAnchorCustodyError(null, 'suite-anchor-custody.anchor-invalid');
  }
  return digestValue({version: PUBLIC_VERSION, format: ANCHOR_CONTENT_FORMAT, anchor: canonical});
}

function anchorReference(value, code) {
  requireExactRecord(value, ['digest', 'value'], code);
  digest(value.digest, code);
  let anchor;
  try {
    anchor = canonicalSuitePublicCheckpointAnchorRecord(value.value);
  } catch {
    throw asSuiteAnchorCustodyError(null, 'suite-anchor-custody.anchor-invalid');
  }
  requireValue(computeSuitePublicCheckpointAnchorDigest(anchor) === value.digest, code);
  return canonicalize({digest: value.digest, value: anchor});
}

export function canonicalSuitePublicAnchorPublication(value) {
  const code = 'suite-anchor-custody.publication-invalid';
  try {
    requireExactRecord(value, [
      'version', 'format', 'sequence', 'previousPublicationDigest', 'storeCommitment',
      'checkpointCommitment', 'trustPolicy', 'anchor',
    ], code);
    requireValue(
      value.version === PUBLIC_VERSION && value.format === PUBLICATION_FORMAT &&
      Number.isSafeInteger(value.sequence) && value.sequence > 0,
      code,
    );
    if (value.sequence === 1) requireValue(value.previousPublicationDigest === null, code);
    else digest(value.previousPublicationDigest, code);
    digest(value.storeCommitment, code);
    const checkpoint = checkpointCommitment(value.checkpointCommitment, code);
    const trustPolicy = policyReference(value.trustPolicy, code);
    const anchor = anchorReference(value.anchor, code);
    requireValue(
      anchor.value.subject.storeCommitment === value.storeCommitment &&
      canonicalEqual(anchor.value.subject.checkpointCommitment, checkpoint) &&
      canonicalEqual(anchor.value.subject.trustPolicy, trustPolicy) &&
      canonicalEqual(anchor.value.signer.trustPolicy, trustPolicy),
      code,
    );
    return canonicalize({...value, checkpointCommitment: checkpoint, trustPolicy, anchor});
  } catch (error) {
    throw asSuiteAnchorCustodyError(error, code);
  }
}

export function computeSuitePublicAnchorPublicationDigest(value) {
  return digestValue({
    version: PUBLIC_VERSION,
    format: PUBLICATION_CONTENT_FORMAT,
    publication: canonicalSuitePublicAnchorPublication(value),
  });
}

export function buildSuitePublicAnchorPublication({
  sequence,
  expectedPreviousPublicationDigest,
  anchor,
  expectedAnchorDigest,
}) {
  try {
    requireValue(Number.isSafeInteger(sequence) && sequence > 0, 'suite-anchor-custody.input-invalid');
    if (sequence === 1) requireValue(expectedPreviousPublicationDigest === null, 'suite-anchor-custody.input-invalid');
    else digest(expectedPreviousPublicationDigest, 'suite-anchor-custody.input-invalid');
    digest(expectedAnchorDigest, 'suite-anchor-custody.input-invalid');
    const canonicalAnchor = canonicalSuitePublicCheckpointAnchorRecord(anchor);
    requireValue(
      computeSuitePublicCheckpointAnchorDigest(canonicalAnchor) === expectedAnchorDigest,
      'suite-anchor-custody.anchor-invalid',
    );
    return canonicalSuitePublicAnchorPublication({
      version: PUBLIC_VERSION,
      format: PUBLICATION_FORMAT,
      sequence,
      previousPublicationDigest: expectedPreviousPublicationDigest,
      storeCommitment: canonicalAnchor.subject.storeCommitment,
      checkpointCommitment: canonicalAnchor.subject.checkpointCommitment,
      trustPolicy: canonicalAnchor.subject.trustPolicy,
      anchor: {digest: expectedAnchorDigest, value: canonicalAnchor},
    });
  } catch (error) {
    throw asSuiteAnchorCustodyError(error, 'suite-anchor-custody.input-invalid');
  }
}

export const SUITE_PUBLIC_ANCHOR_PUBLICATION_FORMAT = PUBLICATION_FORMAT;
