/** @copyright Copyright (c) 2026 LindemannRock */
export class ReleaseVersionContractError extends Error {
  constructor(code) {
    super(code);
    this.name = 'ReleaseVersionContractError';
    this.code = code;
  }
}
