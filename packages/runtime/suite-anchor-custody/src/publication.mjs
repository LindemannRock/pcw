/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';
import {createSuiteCheckpointAnchorWithSigner} from '@proof-carrying-workflows/suite-checkpoint-anchor/external-signing';

import {
  DIGEST_PATTERN,
  PROVIDER_HEAD_PATTERN,
  VERSION,
} from './constants.mjs';
import {
  buildSuiteAnchorPublication,
  canonicalSuiteAnchorProviderReceipt,
  canonicalSuiteAnchorPublication,
  computeSuiteAnchorPublicationDigest,
  computeSuiteCheckpointAnchorDigest,
} from './contracts.mjs';
import {asSuiteAnchorCustodyError, SuiteAnchorCustodyError} from './errors.mjs';
import {requireExactRecord, requireValue} from './structure.mjs';
import {verifySuiteAnchorPublication} from './verification.mjs';

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

export async function createSuiteAnchorPublication(request) {
  try {
    requireExactRecord(request, [
      'version',
      'sequence',
      'expectedPreviousPublicationDigest',
      'storeId',
      'checkpoint',
      'expectedCheckpointDigest',
      'trustPolicy',
      'expectedTrustPolicyDigest',
      'expectedSignerKeyId',
      'signer',
    ], 'suite-anchor-custody.input-invalid');
    requireValue(request.version === VERSION, 'suite-anchor-custody.input-invalid');
    const anchor = await createSuiteCheckpointAnchorWithSigner({
      version: VERSION,
      storeId: request.storeId,
      checkpoint: request.checkpoint,
      expectedCheckpointDigest: request.expectedCheckpointDigest,
      trustPolicy: request.trustPolicy,
      expectedTrustPolicyDigest: request.expectedTrustPolicyDigest,
      expectedSignerKeyId: request.expectedSignerKeyId,
      signer: request.signer,
    });
    return buildSuiteAnchorPublication({
      sequence: request.sequence,
      expectedPreviousPublicationDigest: request.expectedPreviousPublicationDigest,
      storeId: request.storeId,
      checkpoint: request.checkpoint,
      expectedCheckpointDigest: request.expectedCheckpointDigest,
      expectedTrustPolicy: {
        id: request.trustPolicy.id,
        generation: request.trustPolicy.generation,
        digest: request.expectedTrustPolicyDigest,
      },
      anchor,
      expectedAnchorDigest: computeSuiteCheckpointAnchorDigest(anchor),
    });
  } catch (error) {
    throw asSuiteAnchorCustodyError(error, 'suite-anchor-custody.input-invalid');
  }
}

export async function publishSuiteAnchorPublication(request) {
  try {
    requireExactRecord(request, [
      'version',
      'publication',
      'expectedPublicationDigest',
      'expectedProviderHead',
      'expectedCheckpointDigest',
      'trustPolicy',
      'expectedTrustPolicyDigest',
      'expectedSequence',
      'expectedPreviousPublicationDigest',
      'policyContext',
      'publisher',
    ], 'suite-anchor-custody.input-invalid');
    requireValue(
      request.version === VERSION && typeof request.publisher === 'function' &&
      typeof request.expectedPublicationDigest === 'string' &&
      DIGEST_PATTERN.test(request.expectedPublicationDigest) &&
      (request.expectedProviderHead === null || (
        typeof request.expectedProviderHead === 'string' &&
        PROVIDER_HEAD_PATTERN.test(request.expectedProviderHead)
      )),
      'suite-anchor-custody.input-invalid',
    );
    const publication = canonicalSuiteAnchorPublication(request.publication);
    verifySuiteAnchorPublication(publication, {
      expectedPublicationDigest: request.expectedPublicationDigest,
      storeId: publication.store.storeId,
      checkpoint: publication.checkpoint.value,
      expectedCheckpointDigest: request.expectedCheckpointDigest,
      trustPolicy: request.trustPolicy,
      expectedTrustPolicyDigest: request.expectedTrustPolicyDigest,
      expectedSequence: request.expectedSequence,
      expectedPreviousPublicationDigest: request.expectedPreviousPublicationDigest,
      policyContext: request.policyContext,
    });
    const publicationDigest = computeSuiteAnchorPublicationDigest(publication);
    requireValue(
      publicationDigest === request.expectedPublicationDigest,
      'suite-anchor-custody.publication-mismatch',
    );
    const bytes = Buffer.from(`${stableStringify(publication)}\n`, 'utf8');
    let providerReceipt;
    try {
      const callbackPublication = deepFreeze(canonicalize(structuredClone(publication)));
      providerReceipt = await request.publisher({
        version: VERSION,
        publication: callbackPublication,
        publicationDigest,
        publicationBytes: Buffer.from(bytes),
        expectedProviderHead: request.expectedProviderHead,
      });
    } catch {
      throw new SuiteAnchorCustodyError('suite-anchor-custody.provider-failed');
    }
    providerReceipt = canonicalSuiteAnchorProviderReceipt(providerReceipt);
    requireValue(
      providerReceipt.publicationDigest === publicationDigest &&
      providerReceipt.expectedProviderHead === request.expectedProviderHead,
      'suite-anchor-custody.provider-failed',
    );
    return {
      publication,
      publicationDigest,
      providerReceipt,
    };
  } catch (error) {
    throw asSuiteAnchorCustodyError(error, 'suite-anchor-custody.input-invalid');
  }
}
