export class CraftEvidenceValidationError extends Error {
  constructor(code, cause) {
    super(code);
    this.name = 'CraftEvidenceValidationError';
    this.code = code;
    this.cause = cause;
  }
}
