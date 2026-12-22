/** @copyright Copyright (c) 2026 LindemannRock */
const ERROR_MESSAGES = Object.freeze({
  'composition.artifact-invalid': 'The evaluation artifact is invalid.',
  'composition.capture-failed': 'Repository capture could not be completed.',
  'composition.capture-mismatch': 'The evaluation artifact contains an inconsistent capture.',
  'composition.evaluation-mismatch': 'The evaluation artifact contains an inconsistent evaluation.',
  'composition.input-invalid': 'The composition input is invalid.',
  'composition.integrity-mismatch': 'The evaluation artifact integrity check failed.',
  'composition.read-failed': 'An input file could not be read.',
});

export class CompositionError extends Error {
  constructor(code) {
    const portableCode = Object.hasOwn(ERROR_MESSAGES, code) ? code : 'composition.artifact-invalid';
    super(ERROR_MESSAGES[portableCode]);
    this.name = 'CompositionError';
    this.code = portableCode;
  }

  toJSON() {
    return {code: this.code, message: this.message};
  }
}

export function asCompositionError(error, fallbackCode = 'composition.artifact-invalid') {
  return error instanceof CompositionError ? error : new CompositionError(fallbackCode);
}
