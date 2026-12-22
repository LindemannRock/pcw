/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize} from '@proof-carrying-workflows/kernel';
import {canonicalSuiteCheckpointAnchorRecord} from '@proof-carrying-workflows/suite-checkpoint-anchor/verification';
import {
  computeCheckpointDigest,
  createStoreManifest,
  validateCheckpoint,
} from '@proof-carrying-workflows/suite-store/contracts';

import {
  ANCHOR_CONTENT_FORMAT,
  DIGEST_PATTERN,
  ID_PATTERN,
  PUBLICATION_CONTENT_FORMAT,
  PUBLICATION_FORMAT,
  PROVIDER_HEAD_PATTERN,
  PROVIDER_TOKEN_PATTERN,
  PUBLICATION_OUTCOMES,
  VERSION,
} from './constants.mjs';
import {digestValue} from './digests.mjs';
import {asSuiteAnchorCustodyError} from './errors.mjs';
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

function checkpointReference(value, code) {
  requireExactRecord(value, ['digest', 'value'], code);
  digest(value.digest, code);
  let checkpoint;
  try {
    checkpoint = validateCheckpoint(value.value);
  } catch {
    throw asSuiteAnchorCustodyError(null, 'suite-anchor-custody.checkpoint-invalid');
  }
  requireValue(computeCheckpointDigest(checkpoint) === value.digest, code);
  return canonicalize({digest: value.digest, value: checkpoint});
}

function anchorReference(value, code) {
  requireExactRecord(value, ['digest', 'value'], code);
  digest(value.digest, code);
  let anchor;
  try {
    anchor = canonicalSuiteCheckpointAnchorRecord(value.value);
  } catch {
    throw asSuiteAnchorCustodyError(null, 'suite-anchor-custody.anchor-invalid');
  }
  requireValue(computeSuiteCheckpointAnchorDigest(anchor) === value.digest, code);
  return canonicalize({digest: value.digest, value: anchor});
}

export function computeSuiteCheckpointAnchorDigest(anchor) {
  let canonical;
  try {
    canonical = canonicalSuiteCheckpointAnchorRecord(anchor);
  } catch {
    throw asSuiteAnchorCustodyError(null, 'suite-anchor-custody.anchor-invalid');
  }
  return digestValue({version: VERSION, format: ANCHOR_CONTENT_FORMAT, anchor: canonical});
}

export function canonicalSuiteAnchorPublication(value) {
  const code = 'suite-anchor-custody.publication-invalid';
  try {
    requireExactRecord(value, [
      'version',
      'format',
      'sequence',
      'previousPublicationDigest',
      'store',
      'checkpoint',
      'trustPolicy',
      'anchor',
    ], code);
    requireValue(
      value.version === VERSION && value.format === PUBLICATION_FORMAT &&
      Number.isSafeInteger(value.sequence) && value.sequence > 0,
      code,
    );
    if (value.sequence === 1) requireValue(value.previousPublicationDigest === null, code);
    else digest(value.previousPublicationDigest, code);
    requireExactRecord(value.store, ['storeId', 'storeDigest'], code);
    requireValue(
      typeof value.store.storeId === 'string' && ID_PATTERN.test(value.store.storeId),
      code,
    );
    digest(value.store.storeDigest, code);
    const checkpoint = checkpointReference(value.checkpoint, code);
    const trustPolicy = policyReference(value.trustPolicy, code);
    const anchor = anchorReference(value.anchor, code);
    const expectedStoreDigest = digestValue(createStoreManifest(value.store.storeId));
    requireValue(
      value.store.storeDigest === expectedStoreDigest &&
      checkpoint.value.storeDigest === expectedStoreDigest &&
      canonicalEqual(anchor.value.subject.store, value.store) &&
      canonicalEqual(anchor.value.subject.checkpoint, checkpoint.value) &&
      anchor.value.subject.checkpointDigest === checkpoint.digest &&
      canonicalEqual(anchor.value.subject.trustPolicy, trustPolicy) &&
      canonicalEqual(anchor.value.signer.trustPolicy, trustPolicy),
      code,
    );
    return canonicalize({...value, checkpoint, trustPolicy, anchor});
  } catch (error) {
    throw asSuiteAnchorCustodyError(error, code);
  }
}

export function computeSuiteAnchorPublicationDigest(value) {
  return digestValue({
    version: VERSION,
    format: PUBLICATION_CONTENT_FORMAT,
    publication: canonicalSuiteAnchorPublication(value),
  });
}

function providerHead(value, code) {
  requireValue(
    value === null || (typeof value === 'string' && PROVIDER_HEAD_PATTERN.test(value)),
    code,
  );
}

export function canonicalSuiteAnchorProviderReceipt(value) {
  const code = 'suite-anchor-custody.provider-failed';
  try {
    requireExactRecord(value, [
      'version',
      'outcome',
      'publicationDigest',
      'providerKind',
      'providerScope',
      'expectedProviderHead',
      'observedProviderHead',
      'publishedProviderHead',
      'recovery',
      'remoteDurability',
      'rollbackResistance',
    ], code);
    requireValue(
      value.version === VERSION &&
      PUBLICATION_OUTCOMES.includes(value.outcome) &&
      typeof value.publicationDigest === 'string' && DIGEST_PATTERN.test(value.publicationDigest) &&
      typeof value.providerKind === 'string' && PROVIDER_TOKEN_PATTERN.test(value.providerKind) &&
      typeof value.providerScope === 'string' && PROVIDER_TOKEN_PATTERN.test(value.providerScope) &&
      typeof value.recovery === 'string' && PROVIDER_TOKEN_PATTERN.test(value.recovery) &&
      value.remoteDurability === 'not-asserted' &&
      value.rollbackResistance === 'not-asserted',
      code,
    );
    providerHead(value.expectedProviderHead, code);
    providerHead(value.observedProviderHead, code);
    providerHead(value.publishedProviderHead, code);
    if (value.outcome === 'published') {
      requireValue(
        value.publishedProviderHead !== null &&
        value.observedProviderHead === value.publishedProviderHead,
        code,
      );
    } else {
      requireValue(value.publishedProviderHead === null, code);
    }
    return canonicalize(value);
  } catch (error) {
    throw asSuiteAnchorCustodyError(error, code);
  }
}

export function buildSuiteAnchorPublication(request) {
  const code = 'suite-anchor-custody.input-invalid';
  try {
    requireExactRecord(request, [
      'sequence',
      'expectedPreviousPublicationDigest',
      'storeId',
      'checkpoint',
      'expectedCheckpointDigest',
      'expectedTrustPolicy',
      'anchor',
      'expectedAnchorDigest',
    ], code);
    const {
      sequence,
      expectedPreviousPublicationDigest,
      storeId,
      checkpoint,
      expectedCheckpointDigest,
      expectedTrustPolicy,
      anchor,
      expectedAnchorDigest,
    } = request;
    requireValue(Number.isSafeInteger(sequence) && sequence > 0, code);
    if (sequence === 1) requireValue(expectedPreviousPublicationDigest === null, code);
    else digest(expectedPreviousPublicationDigest, code);
    requireExactRecord(expectedTrustPolicy, ['id', 'generation', 'digest'], code);
    digest(expectedCheckpointDigest, code);
    digest(expectedAnchorDigest, code);
    const storeDigest = digestValue(createStoreManifest(storeId));
    const publication = canonicalSuiteAnchorPublication({
      version: VERSION,
      format: PUBLICATION_FORMAT,
      sequence,
      previousPublicationDigest: expectedPreviousPublicationDigest,
      store: {storeId, storeDigest},
      checkpoint: {digest: expectedCheckpointDigest, value: checkpoint},
      trustPolicy: expectedTrustPolicy,
      anchor: {digest: expectedAnchorDigest, value: anchor},
    });
    return publication;
  } catch (error) {
    throw asSuiteAnchorCustodyError(error, code);
  }
}

export const SUITE_ANCHOR_PUBLICATION_FORMAT = PUBLICATION_FORMAT;
