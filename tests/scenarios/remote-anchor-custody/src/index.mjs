/** @copyright Copyright (c) 2026 LindemannRock */
export {runInjectedRemoteAnchorCustodyScenario} from './scenario.mjs';

export const REMOTE_ANCHOR_CUSTODY_LIMITATIONS = Object.freeze({
  pilotQualification: false,
  realKeychainAccessed: false,
  realGitHubAccessed: false,
  keyCustody: 'exportable-key-injected-simulation',
  remoteDurability: 'not-asserted',
  protectionState: 'unavailable',
  rollbackResistance: 'not-asserted',
});
