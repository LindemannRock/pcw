/** @copyright Copyright (c) 2026 LindemannRock */
const ERROR_MESSAGES = Object.freeze({
  'authenticated-provenance.attestation-invalid': 'The evidence attestation is invalid.',
  'authenticated-provenance.evidence-invalid': 'The evidence artifact is invalid.',
  'authenticated-provenance.input-invalid': 'The authenticated-provenance input is invalid.',
  'authenticated-provenance.key-invalid': 'The signing or verification key is invalid.',
  'authenticated-provenance.key-unauthorized': 'The key is not authorized by the selected trust policy.',
  'authenticated-provenance.linked-proof-invalid': 'The linked-proof bundle is invalid.',
  'authenticated-provenance.policy-anchor-mismatch': 'The trust policy does not match the external anchor.',
  'authenticated-provenance.policy-invalid': 'The trust policy is invalid.',
  'authenticated-provenance.read-failed': 'An input file could not be read.',
  'authenticated-provenance.runtime-policy-invalid': 'The external-runtime trust policy is invalid.',
  'authenticated-provenance.runtime-subject-invalid': 'The external-runtime attestation subject is invalid.',
  'authenticated-provenance.signature-invalid': 'The evidence attestation signature is invalid.',
  'authenticated-provenance.subject-mismatch': 'The attestation does not describe the supplied evidence.',
});

export class AuthenticatedProvenanceError extends Error {
  constructor(code) {
    const portableCode = Object.hasOwn(ERROR_MESSAGES, code)
      ? code
      : 'authenticated-provenance.attestation-invalid';
    super(ERROR_MESSAGES[portableCode]);
    this.name = 'AuthenticatedProvenanceError';
    this.code = portableCode;
  }

  toJSON() {
    return {code: this.code, message: this.message};
  }
}

export function asAuthenticatedProvenanceError(
  error,
  fallbackCode = 'authenticated-provenance.attestation-invalid',
) {
  return error instanceof AuthenticatedProvenanceError
    ? error
    : new AuthenticatedProvenanceError(fallbackCode);
}
