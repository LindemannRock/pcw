/** @copyright Copyright (c) 2026 LindemannRock */
import {readFile} from 'node:fs/promises';

import {readJson, sha256} from './container-support.mjs';

const DIGEST = /^[0-9a-f]{64}$/u;

export function requireAuthorityDigestBoundary({
  expectedAuthorityDigest,
  currentAuthorityDigest,
  handoffAuthorityDigest,
}) {
  if (
    !DIGEST.test(expectedAuthorityDigest) ||
    !DIGEST.test(currentAuthorityDigest) ||
    !DIGEST.test(handoffAuthorityDigest) ||
    currentAuthorityDigest !== expectedAuthorityDigest ||
    handoffAuthorityDigest !== expectedAuthorityDigest
  ) throw new Error('authority boundary changed');
}

export async function readAndVerifyAuthorityBoundary({
  authorityPath,
  expectedAuthorityDigest,
  handoffPath,
}) {
  const authorityBytes = await readFile(authorityPath);
  const authority = JSON.parse(authorityBytes.toString('utf8'));
  const handoff = await readJson(handoffPath);
  requireAuthorityDigestBoundary({
    expectedAuthorityDigest,
    currentAuthorityDigest: sha256(authorityBytes),
    handoffAuthorityDigest: handoff.authorityDigest,
  });
  return {authority, handoff};
}
