/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize} from '@proof-carrying-workflows/kernel';
import {verifySuiteCheckpointAnchor} from '@proof-carrying-workflows/suite-checkpoint-anchor/verification';

import {DIGEST_PATTERN, VERSION} from './constants.mjs';
import {
  canonicalSuiteAnchorPublication,
  computeSuiteAnchorPublicationDigest,
} from './contracts.mjs';
import {asSuiteAnchorCustodyError} from './errors.mjs';
import {canonicalEqual, requireExactRecord, requireValue} from './structure.mjs';

function digest(value, code) {
  requireValue(typeof value === 'string' && DIGEST_PATTERN.test(value), code);
}

function verifyExpectedPublication(publication, options) {
  const code = 'suite-anchor-custody.input-invalid';
  requireExactRecord(options, [
    'expectedPublicationDigest',
    'storeId',
    'checkpoint',
    'expectedCheckpointDigest',
    'trustPolicy',
    'expectedTrustPolicyDigest',
    'expectedSequence',
    'expectedPreviousPublicationDigest',
    'policyContext',
  ], code);
  digest(options.expectedPublicationDigest, code);
  requireValue(
    Number.isSafeInteger(options.expectedSequence) && options.expectedSequence > 0,
    code,
  );
  if (options.expectedSequence === 1) {
    requireValue(options.expectedPreviousPublicationDigest === null, code);
  } else {
    digest(options.expectedPreviousPublicationDigest, code);
  }
  requireValue(
    computeSuiteAnchorPublicationDigest(publication) === options.expectedPublicationDigest,
    'suite-anchor-custody.publication-mismatch',
  );
  requireValue(
    publication.sequence === options.expectedSequence &&
    publication.previousPublicationDigest === options.expectedPreviousPublicationDigest &&
    publication.store.storeId === options.storeId &&
    publication.checkpoint.digest === options.expectedCheckpointDigest &&
    canonicalEqual(publication.checkpoint.value, options.checkpoint) &&
    publication.trustPolicy.digest === options.expectedTrustPolicyDigest,
    'suite-anchor-custody.expected-head-mismatch',
  );
  const anchorVerification = verifySuiteCheckpointAnchor(publication.anchor.value, {
    storeId: options.storeId,
    checkpoint: options.checkpoint,
    expectedCheckpointDigest: options.expectedCheckpointDigest,
    trustPolicy: options.trustPolicy,
    expectedTrustPolicyDigest: options.expectedTrustPolicyDigest,
    policyContext: options.policyContext,
  });
  requireValue(
    canonicalEqual(publication.trustPolicy, anchorVerification.trustPolicy),
    'suite-anchor-custody.expected-head-mismatch',
  );
  return anchorVerification;
}

export function verifySuiteAnchorPublication(value, options) {
  try {
    const publication = canonicalSuiteAnchorPublication(value);
    const anchorVerification = verifyExpectedPublication(publication, options);
    return canonicalize({
      version: VERSION,
      verificationContext: 'expected-publication',
      publicationDigest: options.expectedPublicationDigest,
      sequence: publication.sequence,
      previousPublicationDigest: publication.previousPublicationDigest,
      store: publication.store,
      checkpointDigest: publication.checkpoint.digest,
      anchorDigest: publication.anchor.digest,
      trustPolicy: publication.trustPolicy,
      signerKeyId: anchorVerification.keyId,
      headMatched: true,
      policyCurrentness: 'not-asserted',
      rollbackResistance: 'not-asserted',
      domainCurrentness: 'not-asserted',
      certification: 'not-issued',
    });
  } catch (error) {
    throw asSuiteAnchorCustodyError(error);
  }
}

function policySelectionMap(selections) {
  const code = 'suite-anchor-custody.input-invalid';
  requireValue(Array.isArray(selections), code);
  const map = new Map();
  for (const selection of selections) {
    requireExactRecord(selection, [
      'publicationDigest',
      'trustPolicy',
      'expectedTrustPolicyDigest',
      'policyContext',
    ], code);
    digest(selection.publicationDigest, code);
    requireValue(!map.has(selection.publicationDigest), code);
    map.set(selection.publicationDigest, selection);
  }
  return map;
}

function verifyChain(publications, policySelections) {
  const code = 'suite-anchor-custody.chain-invalid';
  requireValue(Array.isArray(publications) && publications.length > 0, code);
  const selections = policySelectionMap(policySelections);
  let previousDigest = null;
  let store = null;
  let checkpoint = null;
  const entries = [];
  for (const [index, value] of publications.entries()) {
    const publication = canonicalSuiteAnchorPublication(value);
    const publicationDigest = computeSuiteAnchorPublicationDigest(publication);
    requireValue(
      publication.sequence === index + 1 && publication.previousPublicationDigest === previousDigest,
      code,
    );
    if (store === null) {
      store = publication.store;
      checkpoint = publication.checkpoint;
    } else {
      requireValue(canonicalEqual(publication.store, store), code);
      requireValue(
        publication.checkpoint.value.ledger.eventCount > checkpoint.value.ledger.eventCount ||
        (publication.checkpoint.value.ledger.eventCount === checkpoint.value.ledger.eventCount &&
          publication.checkpoint.digest === checkpoint.digest),
        code,
      );
      checkpoint = publication.checkpoint;
    }
    const selection = selections.get(publicationDigest);
    requireValue(selection !== undefined, code);
    verifyExpectedPublication(publication, {
      expectedPublicationDigest: publicationDigest,
      storeId: publication.store.storeId,
      checkpoint: publication.checkpoint.value,
      expectedCheckpointDigest: publication.checkpoint.digest,
      trustPolicy: selection.trustPolicy,
      expectedTrustPolicyDigest: selection.expectedTrustPolicyDigest,
      expectedSequence: publication.sequence,
      expectedPreviousPublicationDigest: publication.previousPublicationDigest,
      policyContext: selection.policyContext,
    });
    entries.push({sequence: publication.sequence, publicationDigest});
    previousDigest = publicationDigest;
  }
  requireValue(selections.size === entries.length, code);
  return {entries, headPublicationDigest: previousDigest};
}

export function verifySuiteAnchorPublicationChain(publications, options) {
  try {
    requireExactRecord(options, ['expectedHeadPublicationDigest', 'policySelections'], 'suite-anchor-custody.input-invalid');
    digest(options.expectedHeadPublicationDigest, 'suite-anchor-custody.input-invalid');
    const result = verifyChain(publications, options.policySelections);
    requireValue(
      result.headPublicationDigest === options.expectedHeadPublicationDigest,
      'suite-anchor-custody.expected-head-mismatch',
    );
    return canonicalize({
      version: VERSION,
      verificationContext: 'expected-publication-chain',
      entries: result.entries,
      headPublicationDigest: result.headPublicationDigest,
      headMatched: true,
      policyCurrentness: 'not-asserted',
      rollbackResistance: 'not-asserted',
      domainCurrentness: 'not-asserted',
      certification: 'not-issued',
    });
  } catch (error) {
    throw asSuiteAnchorCustodyError(error, 'suite-anchor-custody.chain-invalid');
  }
}

export function verifyHistoricalSuiteAnchorPublicationChain(publications, policySelections) {
  try {
    const result = verifyChain(publications, policySelections);
    return canonicalize({
      version: VERSION,
      verificationContext: 'historical-consistency-only',
      entries: result.entries,
      headPublicationDigest: result.headPublicationDigest,
      expectedHeadPublicationDigest: null,
      headMatched: 'not-asserted',
      policyCurrentness: 'not-asserted',
      rollbackResistance: 'not-asserted',
      domainCurrentness: 'not-asserted',
      certification: 'not-issued',
    });
  } catch (error) {
    throw asSuiteAnchorCustodyError(error, 'suite-anchor-custody.chain-invalid');
  }
}
