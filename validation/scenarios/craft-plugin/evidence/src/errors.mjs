/** @copyright Copyright (c) 2026 LindemannRock */
export class CraftEvidenceValidationError extends Error {
  constructor(code, cause) {
    super(code);
    this.name = 'CraftEvidenceValidationError';
    this.code = code;
    this.cause = cause;
  }
}
