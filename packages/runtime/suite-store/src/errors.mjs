/** @copyright Copyright (c) 2026 LindemannRock */
export class SuiteStoreError extends Error {
  constructor(code, exitCode = 2) {
    super(code);
    this.name = 'SuiteStoreError';
    this.code = code;
    this.exitCode = exitCode;
  }

  toJSON() {
    return {code: this.code, message: this.message};
  }
}

export function asSuiteStoreError(error) {
  if (error instanceof SuiteStoreError) return error;
  return new SuiteStoreError('suite-store.operation-failed');
}
