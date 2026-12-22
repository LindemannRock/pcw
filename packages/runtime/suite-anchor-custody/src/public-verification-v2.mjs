/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize} from '@proof-carrying-workflows/kernel';
import {
  verifySuitePublicCheckpointAnchor,
  verifySuitePublicCheckpointAnchorSignature,
} from '@proof-carrying-workflows/suite-checkpoint-anchor/public-verification-v2';

import {asSuiteAnchorCustodyError} from './errors.mjs';
import {
  canonicalSuitePublicAnchorPublication,
  computeSuitePublicAnchorPublicationDigest,
} from './public-contracts-v2.mjs';
import {DIGEST_PATTERN, PUBLIC_VERSION} from './public-constants-v2.mjs';
import {canonicalEqual, requireExactRecord, requireValue} from './structure.mjs';

function digest(value, code) {
  requireValue(typeof value === 'string' && DIGEST_PATTERN.test(value), code);
}

function commonExpected(publication, options) {
  const code = 'suite-anchor-custody.input-invalid';
  digest(options.expectedPublicationDigest, code);
  requireValue(
    Number.isSafeInteger(options.expectedSequence) && options.expectedSequence > 0 &&
    publication.sequence === options.expectedSequence &&
    publication.previousPublicationDigest === options.expectedPreviousPublicationDigest &&
    publication.storeCommitment === options.expectedStoreCommitment &&
    canonicalEqual(publication.checkpointCommitment, options.expectedCheckpointCommitment) &&
    publication.trustPolicy.digest === options.expectedTrustPolicyDigest,
    'suite-anchor-custody.expected-head-mismatch',
  );
  if (options.expectedSequence === 1) requireValue(options.expectedPreviousPublicationDigest === null, code);
  else digest(options.expectedPreviousPublicationDigest, code);
  requireValue(
    computeSuitePublicAnchorPublicationDigest(publication) === options.expectedPublicationDigest,
    'suite-anchor-custody.publication-mismatch',
  );
}

export function verifySuitePublicAnchorPublication(value, options) {
  try {
    requireExactRecord(options, [
      'expectedPublicationDigest', 'expectedSequence', 'expectedPreviousPublicationDigest',
      'expectedStoreCommitment', 'expectedCheckpointCommitment', 'storeId', 'checkpoint',
      'expectedCheckpointDigest', 'trustPolicy', 'expectedTrustPolicyDigest',
      'expectedKeyPurpose', 'expectedKeyNotAfter', 'evaluationTime', 'policyContext',
    ], 'suite-anchor-custody.input-invalid');
    const publication = canonicalSuitePublicAnchorPublication(value);
    commonExpected(publication, options);
    const anchor = verifySuitePublicCheckpointAnchor(publication.anchor.value, {
      storeId: options.storeId,
      checkpoint: options.checkpoint,
      expectedCheckpointDigest: options.expectedCheckpointDigest,
      trustPolicy: options.trustPolicy,
      expectedTrustPolicyDigest: options.expectedTrustPolicyDigest,
      expectedKeyPurpose: options.expectedKeyPurpose,
      expectedKeyNotAfter: options.expectedKeyNotAfter,
      evaluationTime: options.evaluationTime,
      policyContext: options.policyContext,
    });
    requireValue(
      anchor.storeCommitment === options.expectedStoreCommitment &&
      canonicalEqual(anchor.checkpointCommitment, options.expectedCheckpointCommitment),
      'suite-anchor-custody.expected-head-mismatch',
    );
    return canonicalize({
      version: PUBLIC_VERSION,
      verificationContext: 'expected-private-checkpoint-publication',
      publicationDigest: options.expectedPublicationDigest,
      sequence: publication.sequence,
      previousPublicationDigest: publication.previousPublicationDigest,
      storeCommitment: publication.storeCommitment,
      checkpointCommitment: publication.checkpointCommitment,
      anchorDigest: publication.anchor.digest,
      trustPolicy: publication.trustPolicy,
      signerKeyId: anchor.keyId,
      purpose: anchor.purpose,
      notAfter: anchor.notAfter,
      evaluationTime: anchor.evaluationTime,
      timeSource: anchor.timeSource,
      privateCheckpointMatched: true,
      headMatched: true,
      policyCurrentness: 'not-asserted',
      rollbackResistance: 'not-asserted',
      certification: 'not-issued',
    });
  } catch (error) {
    throw asSuiteAnchorCustodyError(error);
  }
}

export function verifySuitePublicAnchorPublicationSignature(value, options) {
  try {
    requireExactRecord(options, [
      'expectedPublicationDigest', 'expectedSequence', 'expectedPreviousPublicationDigest',
      'expectedStoreCommitment', 'expectedCheckpointCommitment', 'trustPolicy',
      'expectedTrustPolicyDigest', 'expectedKeyPurpose', 'expectedKeyNotAfter',
      'evaluationTime', 'policyContext',
    ], 'suite-anchor-custody.input-invalid');
    const publication = canonicalSuitePublicAnchorPublication(value);
    commonExpected(publication, options);
    const anchor = verifySuitePublicCheckpointAnchorSignature(publication.anchor.value, {
      trustPolicy: options.trustPolicy,
      expectedTrustPolicyDigest: options.expectedTrustPolicyDigest,
      expectedKeyPurpose: options.expectedKeyPurpose,
      expectedKeyNotAfter: options.expectedKeyNotAfter,
      evaluationTime: options.evaluationTime,
      policyContext: options.policyContext,
    });
    return canonicalize({
      version: PUBLIC_VERSION,
      verificationContext: 'public-commitment-signature-only',
      publicationDigest: options.expectedPublicationDigest,
      sequence: publication.sequence,
      previousPublicationDigest: publication.previousPublicationDigest,
      storeCommitment: publication.storeCommitment,
      checkpointCommitment: publication.checkpointCommitment,
      anchorDigest: publication.anchor.digest,
      trustPolicy: publication.trustPolicy,
      signerKeyId: anchor.keyId,
      purpose: anchor.purpose,
      notAfter: anchor.notAfter,
      evaluationTime: anchor.evaluationTime,
      timeSource: anchor.timeSource,
      privateCheckpointMatched: 'not-asserted',
      headMatched: true,
      policyCurrentness: 'not-asserted',
      rollbackResistance: 'not-asserted',
      certification: 'not-issued',
    });
  } catch (error) {
    throw asSuiteAnchorCustodyError(error);
  }
}

function selectionMap(selections) {
  const map = new Map();
  requireValue(Array.isArray(selections), 'suite-anchor-custody.input-invalid');
  for (const selection of selections) {
    requireExactRecord(selection, [
      'publicationDigest', 'trustPolicy', 'expectedTrustPolicyDigest', 'expectedKeyPurpose',
      'expectedKeyNotAfter', 'evaluationTime', 'policyContext',
    ], 'suite-anchor-custody.input-invalid');
    digest(selection.publicationDigest, 'suite-anchor-custody.input-invalid');
    requireValue(!map.has(selection.publicationDigest), 'suite-anchor-custody.input-invalid');
    map.set(selection.publicationDigest, selection);
  }
  return map;
}

export function verifySuitePublicAnchorPublicationChain(publications, options) {
  try {
    requireExactRecord(options, ['expectedHeadPublicationDigest', 'policySelections'], 'suite-anchor-custody.input-invalid');
    digest(options.expectedHeadPublicationDigest, 'suite-anchor-custody.input-invalid');
    requireValue(Array.isArray(publications) && publications.length > 0, 'suite-anchor-custody.chain-invalid');
    const selections = selectionMap(options.policySelections);
    let predecessor = null;
    let storeCommitment = null;
    const entries = [];
    for (const [index, value] of publications.entries()) {
      const publication = canonicalSuitePublicAnchorPublication(value);
      const publicationDigest = computeSuitePublicAnchorPublicationDigest(publication);
      requireValue(
        publication.sequence === index + 1 && publication.previousPublicationDigest === predecessor,
        'suite-anchor-custody.chain-invalid',
      );
      if (storeCommitment === null) storeCommitment = publication.storeCommitment;
      else requireValue(publication.storeCommitment === storeCommitment, 'suite-anchor-custody.chain-invalid');
      const selection = selections.get(publicationDigest);
      requireValue(selection !== undefined, 'suite-anchor-custody.chain-invalid');
      verifySuitePublicAnchorPublicationSignature(publication, {
        expectedPublicationDigest: publicationDigest,
        expectedSequence: publication.sequence,
        expectedPreviousPublicationDigest: publication.previousPublicationDigest,
        expectedStoreCommitment: publication.storeCommitment,
        expectedCheckpointCommitment: publication.checkpointCommitment,
        trustPolicy: selection.trustPolicy,
        expectedTrustPolicyDigest: selection.expectedTrustPolicyDigest,
        expectedKeyPurpose: selection.expectedKeyPurpose,
        expectedKeyNotAfter: selection.expectedKeyNotAfter,
        evaluationTime: selection.evaluationTime,
        policyContext: selection.policyContext,
      });
      entries.push({sequence: publication.sequence, publicationDigest});
      predecessor = publicationDigest;
    }
    requireValue(
      selections.size === entries.length && predecessor === options.expectedHeadPublicationDigest,
      'suite-anchor-custody.expected-head-mismatch',
    );
    return canonicalize({
      version: PUBLIC_VERSION,
      verificationContext: 'expected-public-commitment-chain',
      entries,
      storeCommitment,
      headPublicationDigest: predecessor,
      headMatched: true,
      privateCheckpointProgression: 'not-asserted',
      rollbackResistance: 'not-asserted',
      certification: 'not-issued',
    });
  } catch (error) {
    throw asSuiteAnchorCustodyError(error, 'suite-anchor-custody.chain-invalid');
  }
}
