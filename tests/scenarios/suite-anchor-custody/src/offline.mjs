/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize} from '@proof-carrying-workflows/kernel';
import {verifySuiteAnchorPublicationChain} from '@proof-carrying-workflows/suite-anchor-custody/verification';

import {asScenarioError} from './errors.mjs';
import {LOCAL_CUSTODY_PREFLIGHT_LIMITATIONS} from './index.mjs';

export function verifyLocalCustodyPreflightOffline({publications, policySelections, expectedHeadPublicationDigest}) {
  try {
    const verification = verifySuiteAnchorPublicationChain(publications, {
      expectedHeadPublicationDigest,
      policySelections,
    });
    return canonicalize({
      version: '1',
      scenario: 'suite-anchor-custody-local-preflight',
      publicationCount: publications.length,
      headPublicationDigest: verification.headPublicationDigest,
      expectedHeadMatched: verification.headMatched,
      repositoryAccessed: false,
      storeAccessed: false,
      targetAccessed: false,
      ...LOCAL_CUSTODY_PREFLIGHT_LIMITATIONS,
    });
  } catch (error) {
    throw asScenarioError(error, 'scenario.offline-verification-failed');
  }
}
