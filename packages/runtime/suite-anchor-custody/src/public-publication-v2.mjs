/** @copyright Copyright (c) 2026 LindemannRock */
import {createSuitePublicCheckpointAnchorWithSigner} from '@proof-carrying-workflows/suite-checkpoint-anchor/public-external-signing-v2';

import {asSuiteAnchorCustodyError} from './errors.mjs';
import {
  buildSuitePublicAnchorPublication,
  computeSuitePublicCheckpointAnchorDigest,
} from './public-contracts-v2.mjs';
import {PUBLIC_VERSION} from './public-constants-v2.mjs';
import {requireExactRecord, requireValue} from './structure.mjs';

export async function createSuitePublicAnchorPublication(request) {
  try {
    requireExactRecord(request, [
      'version', 'sequence', 'expectedPreviousPublicationDigest', 'storeId', 'checkpoint',
      'expectedCheckpointDigest', 'trustPolicy', 'expectedTrustPolicyDigest',
      'expectedSignerKeyId', 'expectedKeyPurpose', 'expectedKeyNotAfter',
      'evaluationTime', 'signer',
    ], 'suite-anchor-custody.input-invalid');
    requireValue(request.version === PUBLIC_VERSION, 'suite-anchor-custody.input-invalid');
    const anchor = await createSuitePublicCheckpointAnchorWithSigner({
      version: request.version,
      storeId: request.storeId,
      checkpoint: request.checkpoint,
      expectedCheckpointDigest: request.expectedCheckpointDigest,
      trustPolicy: request.trustPolicy,
      expectedTrustPolicyDigest: request.expectedTrustPolicyDigest,
      expectedSignerKeyId: request.expectedSignerKeyId,
      expectedKeyPurpose: request.expectedKeyPurpose,
      expectedKeyNotAfter: request.expectedKeyNotAfter,
      evaluationTime: request.evaluationTime,
      signer: request.signer,
    });
    return buildSuitePublicAnchorPublication({
      sequence: request.sequence,
      expectedPreviousPublicationDigest: request.expectedPreviousPublicationDigest,
      anchor,
      expectedAnchorDigest: computeSuitePublicCheckpointAnchorDigest(anchor),
    });
  } catch (error) {
    throw asSuiteAnchorCustodyError(error, 'suite-anchor-custody.input-invalid');
  }
}
