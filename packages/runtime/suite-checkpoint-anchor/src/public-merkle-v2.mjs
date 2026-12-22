/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';

import {canonicalize, compareStrings, stableStringify} from '@proof-carrying-workflows/kernel';
import {validateCheckpoint, validateTargetSnapshot} from '@proof-carrying-workflows/suite-store/contracts';

import {
  DIGEST_PATTERN,
  ID_PATTERN,
  MAX_TARGET_TREE_SIZE,
  PUBLIC_VERSION,
  TARGET_LEAF_FORMAT,
  TARGET_PROOF_FORMAT,
  TREE_ALGORITHM,
} from './public-constants-v2.mjs';
import {asSuiteCheckpointAnchorError} from './errors.mjs';
import {requireExactRecord, requireValue} from './structure.mjs';

function rawDigest(bytes) {
  return createHash('sha256').update(bytes).digest();
}

function rawPortableDigest(value, code) {
  requireValue(typeof value === 'string' && DIGEST_PATTERN.test(value), code);
  return Buffer.from(value.slice('sha256:'.length), 'hex');
}

function canonicalLeaf(value, code = 'suite-checkpoint-anchor.merkle-leaf-invalid') {
  requireExactRecord(value, [
    'version', 'format', 'targetId', 'targetHead', 'claimHeads', 'runHeads',
  ], code);
  requireValue(
    value.version === PUBLIC_VERSION && value.format === TARGET_LEAF_FORMAT &&
    typeof value.targetId === 'string' && ID_PATTERN.test(value.targetId) &&
    Array.isArray(value.claimHeads) && Array.isArray(value.runHeads),
    code,
  );
  if (value.targetHead === null) {
    requireValue(value.claimHeads.length > 0 || value.runHeads.length > 0, code);
  } else {
    requireExactRecord(value.targetHead, ['snapshot', 'transitionDigest'], code);
    try {
      validateTargetSnapshot({targetId: value.targetId, snapshot: value.targetHead.snapshot}, code);
    } catch {
      requireValue(false, code);
    }
    requireValue(typeof value.targetHead.transitionDigest === 'string' && DIGEST_PATTERN.test(value.targetHead.transitionDigest), code);
  }
  let previousClaim = null;
  for (const claim of value.claimHeads) {
    requireExactRecord(claim, ['workflowId', 'claimId', 'claimDigest'], code);
    requireValue(
      typeof claim.workflowId === 'string' && ID_PATTERN.test(claim.workflowId) &&
      typeof claim.claimId === 'string' && ID_PATTERN.test(claim.claimId) &&
      typeof claim.claimDigest === 'string' && DIGEST_PATTERN.test(claim.claimDigest),
      code,
    );
    const identity = `${claim.workflowId}\u0000${claim.claimId}`;
    requireValue(previousClaim === null || compareStrings(previousClaim, identity) < 0, code);
    previousClaim = identity;
  }
  let previousRun = null;
  for (const run of value.runHeads) {
    requireExactRecord(run, ['runId', 'runDigest'], code);
    requireValue(
      typeof run.runId === 'string' && ID_PATTERN.test(run.runId) &&
      typeof run.runDigest === 'string' && DIGEST_PATTERN.test(run.runDigest),
      code,
    );
    requireValue(previousRun === null || compareStrings(previousRun, run.runId) < 0, code);
    previousRun = run.runId;
  }
  return canonicalize(value);
}

function leafHash(leaf) {
  const bytes = Buffer.from(stableStringify(canonicalLeaf(leaf)), 'utf8');
  return rawDigest(Buffer.concat([Buffer.from([0x00]), bytes]));
}

function nodeHash(left, right) {
  return rawDigest(Buffer.concat([Buffer.from([0x01]), left, right]));
}

function largestPowerOfTwoLessThan(value) {
  let result = 1;
  while (result * 2 < value) result *= 2;
  return result;
}

function treeHash(hashes) {
  if (hashes.length === 0) return rawDigest(Buffer.alloc(0));
  if (hashes.length === 1) return hashes[0];
  const split = largestPowerOfTwoLessThan(hashes.length);
  return nodeHash(treeHash(hashes.slice(0, split)), treeHash(hashes.slice(split)));
}

function auditPath(hashes, index) {
  if (hashes.length === 1) return [];
  const split = largestPowerOfTwoLessThan(hashes.length);
  if (index < split) {
    return [...auditPath(hashes.slice(0, split), index), treeHash(hashes.slice(split))];
  }
  return [...auditPath(hashes.slice(split), index - split), treeHash(hashes.slice(0, split))];
}

function rootFromAuditPath(leaf, index, treeSize, siblings, code) {
  let cursor = 0;
  function reconstruct(position, size) {
    if (size === 1) return leafHash(leaf);
    const split = largestPowerOfTwoLessThan(size);
    if (position < split) {
      const left = reconstruct(position, split);
      requireValue(cursor < siblings.length, code);
      const right = rawPortableDigest(siblings[cursor], code);
      cursor += 1;
      return nodeHash(left, right);
    }
    const right = reconstruct(position - split, size - split);
    requireValue(cursor < siblings.length, code);
    const left = rawPortableDigest(siblings[cursor], code);
    cursor += 1;
    return nodeHash(left, right);
  }
  const hash = reconstruct(index, treeSize);
  requireValue(cursor === siblings.length, code);
  return `sha256:${hash.toString('hex')}`;
}

export function buildSuiteCheckpointTargetLeaves(checkpointValue) {
  try {
    const checkpoint = validateCheckpoint(checkpointValue);
    const targetIds = new Set([
      ...checkpoint.targetHeads.map(({targetId}) => targetId),
      ...checkpoint.claimHeads.map(({targetId}) => targetId),
      ...checkpoint.runHeads.map(({targetId}) => targetId),
    ]);
    requireValue(targetIds.size <= MAX_TARGET_TREE_SIZE, 'suite-checkpoint-anchor.checkpoint-invalid');
    return Object.freeze([...targetIds].sort(compareStrings).map((targetId) => canonicalLeaf({
      version: PUBLIC_VERSION,
      format: TARGET_LEAF_FORMAT,
      targetId,
      targetHead: checkpoint.targetHeads.find((entry) => entry.targetId === targetId) === undefined
        ? null
        : (() => {
          const {snapshot, transitionDigest} = checkpoint.targetHeads.find((entry) => entry.targetId === targetId);
          return {snapshot, transitionDigest};
        })(),
      claimHeads: checkpoint.claimHeads.filter((entry) => entry.targetId === targetId)
        .map(({workflowId, claimId, claimDigest}) => ({workflowId, claimId, claimDigest})),
      runHeads: checkpoint.runHeads.filter((entry) => entry.targetId === targetId)
        .map(({runId, runDigest}) => ({runId, runDigest})),
    })));
  } catch (error) {
    throw asSuiteCheckpointAnchorError(error, 'suite-checkpoint-anchor.checkpoint-invalid');
  }
}

export function computeSuiteCheckpointTargetMerkleRoot(checkpoint) {
  const leaves = buildSuiteCheckpointTargetLeaves(checkpoint);
  return Object.freeze({
    algorithm: TREE_ALGORITHM,
    treeSize: leaves.length,
    rootDigest: `sha256:${treeHash(leaves.map(leafHash)).toString('hex')}`,
  });
}

export function buildSuiteCheckpointTargetInclusionProof(checkpoint, targetId) {
  try {
    requireValue(typeof targetId === 'string' && ID_PATTERN.test(targetId), 'suite-checkpoint-anchor.input-invalid');
    const leaves = buildSuiteCheckpointTargetLeaves(checkpoint);
    const leafIndex = leaves.findIndex((leaf) => leaf.targetId === targetId);
    requireValue(leafIndex >= 0, 'suite-checkpoint-anchor.merkle-target-missing');
    const hashes = leaves.map(leafHash);
    return canonicalize({
      version: PUBLIC_VERSION,
      format: TARGET_PROOF_FORMAT,
      treeAlgorithm: TREE_ALGORITHM,
      treeSize: leaves.length,
      leafIndex,
      leaf: leaves[leafIndex],
      siblings: auditPath(hashes, leafIndex).map((hash) => `sha256:${hash.toString('hex')}`),
    });
  } catch (error) {
    throw asSuiteCheckpointAnchorError(error, 'suite-checkpoint-anchor.input-invalid');
  }
}

export function verifySuiteCheckpointTargetInclusionProof(proof, {expectedRootDigest, expectedTargetId}) {
  const code = 'suite-checkpoint-anchor.merkle-proof-invalid';
  try {
    requireExactRecord(proof, [
      'version', 'format', 'treeAlgorithm', 'treeSize', 'leafIndex', 'leaf', 'siblings',
    ], code);
    requireValue(
      proof.version === PUBLIC_VERSION && proof.format === TARGET_PROOF_FORMAT &&
      proof.treeAlgorithm === TREE_ALGORITHM && Number.isSafeInteger(proof.treeSize) &&
      proof.treeSize > 0 && proof.treeSize <= MAX_TARGET_TREE_SIZE &&
      Number.isSafeInteger(proof.leafIndex) && proof.leafIndex >= 0 &&
      proof.leafIndex < proof.treeSize && Array.isArray(proof.siblings) &&
      proof.siblings.length <= Math.ceil(Math.log2(proof.treeSize)) &&
      typeof expectedRootDigest === 'string' && DIGEST_PATTERN.test(expectedRootDigest) &&
      typeof expectedTargetId === 'string' && ID_PATTERN.test(expectedTargetId),
      code,
    );
    const leaf = canonicalLeaf(proof.leaf, code);
    requireValue(leaf.targetId === expectedTargetId, code);
    const rootDigest = rootFromAuditPath(leaf, proof.leafIndex, proof.treeSize, proof.siblings, code);
    requireValue(rootDigest === expectedRootDigest, code);
    return canonicalize({
      version: PUBLIC_VERSION,
      inclusionValid: true,
      treeAlgorithm: TREE_ALGORITHM,
      treeSize: proof.treeSize,
      leafIndex: proof.leafIndex,
      rootDigest,
      targetId: leaf.targetId,
      leaf,
      nonInclusion: 'not-proved',
    });
  } catch (error) {
    throw asSuiteCheckpointAnchorError(error, code);
  }
}

export const SUITE_CHECKPOINT_TARGET_TREE_ALGORITHM = TREE_ALGORITHM;
