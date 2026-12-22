/** @copyright Copyright (c) 2026 LindemannRock */
export class OrchestratorError extends Error {
  constructor(code, exitCode = 2) {
    super(code);
    this.name = 'OrchestratorError';
    this.code = code;
    this.exitCode = exitCode;
  }
}

export function asOrchestratorError(error) {
  if (error instanceof OrchestratorError) return error;
  return new OrchestratorError('orchestrator.operation-failed');
}
