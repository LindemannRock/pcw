/** @copyright Copyright (c) 2026 LindemannRock */
const MESSAGES = Object.freeze({
  'suite-checkpoint-anchor.attestation-invalid': 'The suite checkpoint anchor is invalid.',
  'suite-checkpoint-anchor.checkpoint-anchor-mismatch': 'The suite checkpoint does not match the external checkpoint anchor.',
  'suite-checkpoint-anchor.checkpoint-invalid': 'The suite checkpoint is invalid.',
  'suite-checkpoint-anchor.input-invalid': 'The suite checkpoint anchor input is invalid.',
  'suite-checkpoint-anchor.key-invalid': 'The suite checkpoint signing key is invalid.',
  'suite-checkpoint-anchor.key-unauthorized': 'The key is not authorized by the selected trust policy.',
  'suite-checkpoint-anchor.policy-anchor-mismatch': 'The trust policy does not match the external policy anchor.',
  'suite-checkpoint-anchor.policy-invalid': 'The suite checkpoint trust policy is invalid.',
  'suite-checkpoint-anchor.public-attestation-invalid': 'The public suite checkpoint anchor is invalid.',
  'suite-checkpoint-anchor.public-policy-invalid': 'The public suite checkpoint trust policy is invalid.',
  'suite-checkpoint-anchor.public-subject-invalid': 'The public suite checkpoint anchor subject is invalid.',
  'suite-checkpoint-anchor.merkle-leaf-invalid': 'The suite checkpoint target leaf is invalid.',
  'suite-checkpoint-anchor.merkle-proof-invalid': 'The suite checkpoint target inclusion proof is invalid.',
  'suite-checkpoint-anchor.merkle-target-missing': 'The requested target is not present in the suite checkpoint target tree.',
  'suite-checkpoint-anchor.signature-invalid': 'The suite checkpoint anchor signature is invalid.',
  'suite-checkpoint-anchor.signer-failed': 'The external suite checkpoint signer failed.',
  'suite-checkpoint-anchor.subject-invalid': 'The suite checkpoint anchor subject is invalid.',
  'suite-checkpoint-anchor.subject-mismatch': 'The anchor does not describe the supplied suite checkpoint.',
});

export class SuiteCheckpointAnchorError extends Error {
  constructor(code) {
    const portableCode = Object.hasOwn(MESSAGES, code)
      ? code
      : 'suite-checkpoint-anchor.attestation-invalid';
    super(MESSAGES[portableCode]);
    this.name = 'SuiteCheckpointAnchorError';
    this.code = portableCode;
  }

  toJSON() {
    return {code: this.code, message: this.message};
  }
}

export function asSuiteCheckpointAnchorError(error, fallback = 'suite-checkpoint-anchor.attestation-invalid') {
  return error instanceof SuiteCheckpointAnchorError
    ? error
    : new SuiteCheckpointAnchorError(fallback);
}
