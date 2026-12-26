/** @copyright Copyright (c) 2026 LindemannRock */
export class SuiteAnchorCustodyScenarioError extends Error {
  constructor(code) {
    super(code);
    this.name = 'SuiteAnchorCustodyScenarioError';
    this.code = code;
  }

  toJSON() {
    return {code: this.code, message: this.message};
  }
}

export function asScenarioError(error, fallback = 'scenario.suite-anchor-custody-failed') {
  return error instanceof SuiteAnchorCustodyScenarioError
    ? error
    : new SuiteAnchorCustodyScenarioError(fallback);
}
