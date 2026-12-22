/** @copyright Copyright (c) 2026 LindemannRock */
const ERROR_MESSAGES = Object.freeze({
  'linked-proof.artifact-invalid': 'An embedded artifact is invalid.',
  'linked-proof.authority-anchor-mismatch': 'The authority does not match the external anchor.',
  'linked-proof.bundle-invalid': 'The linked-proof bundle is invalid.',
  'linked-proof.input-invalid': 'The linked-proof input is invalid.',
  'linked-proof.integrity-mismatch': 'The linked-proof bundle integrity check failed.',
  'linked-proof.linkage-mismatch': 'The embedded artifacts do not describe the same transition.',
  'linked-proof.read-failed': 'An input file could not be read.',
});

export class LinkedProofError extends Error {
  constructor(code) {
    const portableCode = Object.hasOwn(ERROR_MESSAGES, code)
      ? code
      : 'linked-proof.bundle-invalid';
    super(ERROR_MESSAGES[portableCode]);
    this.name = 'LinkedProofError';
    this.code = portableCode;
  }

  toJSON() {
    return {code: this.code, message: this.message};
  }
}

export function asLinkedProofError(error, fallbackCode = 'linked-proof.bundle-invalid') {
  return error instanceof LinkedProofError ? error : new LinkedProofError(fallbackCode);
}
