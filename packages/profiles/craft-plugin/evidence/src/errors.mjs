/** @copyright Copyright (c) 2026 LindemannRock */
const MESSAGES = Object.freeze({
  'craft-evidence.input-invalid': 'The Craft evidence input is invalid.',
  'craft-evidence.binding-mismatch': 'The externally anchored Craft evidence binding does not match.',
  'craft-evidence.cross-binding-mismatch': 'The supplied Craft, orchestration, kernel, and evidence records do not cross-bind.',
  'craft-evidence.execution-invalid': 'The selected executable resolution is invalid.',
  'craft-evidence.proposal-invalid': 'The Craft evidence proposal is invalid.',
});

export class CraftEvidenceError extends Error {
  constructor(code) {
    const portable = Object.hasOwn(MESSAGES, code) ? code : 'craft-evidence.input-invalid';
    super(MESSAGES[portable]);
    this.name = 'CraftEvidenceError';
    this.code = portable;
  }

  toJSON() {
    return {code: this.code, message: this.message};
  }
}

export function asCraftEvidenceError(error, fallback = 'craft-evidence.input-invalid') {
  return error instanceof CraftEvidenceError ? error : new CraftEvidenceError(fallback);
}
