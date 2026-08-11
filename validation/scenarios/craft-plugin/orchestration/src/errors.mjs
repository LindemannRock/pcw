export class CraftOrchestrationError extends Error {
  constructor(code) {
    super(code);
    this.name = 'CraftOrchestrationError';
    this.code = code;
  }
}

export function asCraftOrchestrationError(error) {
  return error instanceof CraftOrchestrationError ? error : new CraftOrchestrationError('craft-assessment.failed');
}
