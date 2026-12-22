/** @copyright Copyright (c) 2026 LindemannRock */
export class SuiteGovernanceScenarioError extends Error {
  constructor(code, exitCode = 3) {
    super(code);
    this.name = 'SuiteGovernanceScenarioError';
    this.code = code;
    this.exitCode = exitCode;
    this.stack = `${this.name}: ${this.message}`;
  }

  toJSON() {
    return {code: this.code, message: this.message, exitCode: this.exitCode};
  }
}

export function asSuiteGovernanceScenarioError(error) {
  if (error instanceof SuiteGovernanceScenarioError) return error;
  if (typeof error?.code === 'string' && /^[-a-z.]+$/u.test(error.code)) {
    return new SuiteGovernanceScenarioError(error.code, Number.isSafeInteger(error.exitCode) ? error.exitCode : 4);
  }
  return new SuiteGovernanceScenarioError('scenario.failed', 4);
}
