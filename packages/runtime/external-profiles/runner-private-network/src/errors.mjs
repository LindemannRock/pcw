/** @copyright Copyright (c) 2026 LindemannRock */
export class RunnerPrivateNetworkError extends Error {
  constructor(code = 'runner-private-network.invalid') {
    super(code);
    this.name = 'RunnerPrivateNetworkError';
    this.code = code;
  }
}

export function fail(code) { throw new RunnerPrivateNetworkError(code); }
export function asProfileError(error, fallback = 'runner-private-network.invalid') {
  return error instanceof RunnerPrivateNetworkError ? error : new RunnerPrivateNetworkError(fallback);
}
