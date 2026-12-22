/** @copyright Copyright (c) 2026 LindemannRock */
export class ReleasePleaseAdapterError extends Error {
  constructor(code) {
    super(code);
    this.name = 'ReleasePleaseAdapterError';
    this.code = code;
  }
}
