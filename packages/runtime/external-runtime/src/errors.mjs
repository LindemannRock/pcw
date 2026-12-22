/** @copyright Copyright (c) 2026 LindemannRock */
export class ExternalRuntimeError extends Error {
  constructor(code, options = {}) {
    super(code, options);
    this.name = 'ExternalRuntimeError';
    this.code = code;
  }
}

export function fail(code = 'external-runtime.invalid') {
  throw new ExternalRuntimeError(code);
}

export function asExternalRuntimeError(error, fallback = 'external-runtime.invalid') {
  return error instanceof ExternalRuntimeError ? error : new ExternalRuntimeError(fallback);
}
