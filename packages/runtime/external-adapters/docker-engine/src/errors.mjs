/** @copyright Copyright (c) 2026 LindemannRock */
export class DockerEngineAdapterError extends Error {
  constructor(code) {
    super(code);
    this.name = 'DockerEngineAdapterError';
    this.code = code;
  }
}

export function asDockerError(error, fallback = 'docker-engine.failed') {
  return error instanceof DockerEngineAdapterError ? error : new DockerEngineAdapterError(fallback);
}
