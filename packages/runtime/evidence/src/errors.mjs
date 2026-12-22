/** @copyright Copyright (c) 2026 LindemannRock */
const ERROR_MESSAGES = Object.freeze({
  'evidence.artifact-invalid': 'The evidence-run artifact is invalid.',
  'evidence.baseline-mismatch': 'The evidence plan does not match the captured repository baseline.',
  'evidence.capture-failed': 'Repository capture could not be completed.',
  'evidence.check-io-failed': 'An evidence check stream failed.',
  'evidence.check-launch-failed': 'An evidence check could not be launched.',
  'evidence.check-output-overflow': 'An evidence check exceeded its output limit.',
  'evidence.check-signaled': 'An evidence check ended because of a signal.',
  'evidence.check-timeout': 'An evidence check exceeded its runtime limit.',
  'evidence.cleanup-failed': 'Evidence-check process cleanup could not be confirmed.',
  'evidence.executable-changed': 'An evidence-check executable did not match its authorized digest.',
  'evidence.executable-invalid': 'An evidence-check executable is invalid or unsafe.',
  'evidence.input-invalid': 'The evidence-run input is invalid.',
  'evidence.integrity-mismatch': 'The evidence-run artifact integrity check failed.',
  'evidence.interrupted': 'The evidence run was interrupted.',
  'evidence.plan-invalid': 'The evidence plan is invalid.',
  'evidence.platform-unsupported': 'The evidence runner requires a supported POSIX platform.',
  'evidence.read-failed': 'An input file could not be read.',
  'evidence.repository-changed': 'The captured repository state changed during evidence execution.',
  'evidence.repository-invalid': 'The repository location is invalid or unsafe.',
  'evidence.run-failed': 'The evidence run could not be completed.',
  'evidence.working-directory-invalid': 'An evidence-check working directory is invalid or unsafe.',
});

export class EvidenceRunnerError extends Error {
  constructor(code) {
    const portableCode = Object.hasOwn(ERROR_MESSAGES, code) ? code : 'evidence.artifact-invalid';
    super(ERROR_MESSAGES[portableCode]);
    this.name = 'EvidenceRunnerError';
    this.code = portableCode;
  }

  toJSON() {
    return {code: this.code, message: this.message};
  }
}

export function asEvidenceRunnerError(error, fallbackCode = 'evidence.artifact-invalid') {
  return error instanceof EvidenceRunnerError ? error : new EvidenceRunnerError(fallbackCode);
}
