/** @copyright Copyright (c) 2026 LindemannRock */
export const PCW_STANDALONE_DISTRIBUTION = Object.freeze({
  format: 'proof-carrying-workflows.standalone-distribution',
  version: '1',
  command: 'pcw',
  commandSurface: 'product-v1',
  installationContract: '2',
  orchestratorContract: '1',
});

export {
  initializeInstallation,
  INSTALLATION_FORMAT,
  INSTALLATION_VERSION,
  InstallationError,
  updateInstallation,
  validateInstallation,
  validateInstallationRecord,
} from './installation.mjs';
