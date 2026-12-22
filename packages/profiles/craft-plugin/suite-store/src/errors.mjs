/** @copyright Copyright (c) 2026 LindemannRock */
export class CraftSuiteStoreError extends Error {
  constructor(code, exitCode = 2) {
    super(code);
    this.name = 'CraftSuiteStoreError';
    this.code = code;
    this.exitCode = exitCode;
    this.stack = `${this.name}: ${this.message}`;
  }

  toJSON() {
    return {code: this.code, message: this.message, exitCode: this.exitCode};
  }
}

export function asCraftSuiteStoreError(error) {
  if (error instanceof CraftSuiteStoreError) return error;
  return new CraftSuiteStoreError('comparison.inspection-failed', 2);
}
