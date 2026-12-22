/** @copyright Copyright (c) 2026 LindemannRock */
const MESSAGES = Object.freeze({
  'suite-anchor-custody.anchor-invalid': 'The suite checkpoint anchor is invalid.',
  'suite-anchor-custody.chain-invalid': 'The suite anchor publication chain is invalid.',
  'suite-anchor-custody.checkpoint-invalid': 'The suite checkpoint is invalid.',
  'suite-anchor-custody.expected-head-mismatch': 'The publication does not match the externally supplied expected head.',
  'suite-anchor-custody.input-invalid': 'The suite anchor custody input is invalid.',
  'suite-anchor-custody.provider-failed': 'The suite anchor publication provider failed.',
  'suite-anchor-custody.publication-invalid': 'The suite anchor publication is invalid.',
  'suite-anchor-custody.publication-mismatch': 'The suite anchor publication does not match the expected digest.',
});

export class SuiteAnchorCustodyError extends Error {
  constructor(code) {
    const portableCode = Object.hasOwn(MESSAGES, code)
      ? code
      : 'suite-anchor-custody.publication-invalid';
    super(MESSAGES[portableCode]);
    this.name = 'SuiteAnchorCustodyError';
    this.code = portableCode;
  }

  toJSON() {
    return {code: this.code, message: this.message};
  }
}

export function asSuiteAnchorCustodyError(error, fallback = 'suite-anchor-custody.publication-invalid') {
  return error instanceof SuiteAnchorCustodyError
    ? error
    : new SuiteAnchorCustodyError(fallback);
}
