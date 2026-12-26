/** @copyright Copyright (c) 2026 LindemannRock */
export {SuiteAnchorCustodyScenarioError} from './errors.mjs';

export const LOCAL_CUSTODY_PREFLIGHT_LIMITATIONS = Object.freeze({
  providerScope: 'local-bare-repository',
  remoteDurability: 'not-asserted',
  rollbackResistance: 'not-asserted',
  policyCurrentness: 'not-asserted',
  domainCurrentness: 'not-asserted',
  pilotQualification: false,
  certification: 'not-issued',
});
