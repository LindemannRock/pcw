/** @copyright Copyright (c) 2026 LindemannRock */
export class CraftProfileError extends Error {
  constructor(code) {
    super(code);
    this.name = 'CraftProfileError';
    this.code = code;
  }
}

export function asCraftProfileError(error) {
  if (error instanceof CraftProfileError) return error;
  return new CraftProfileError('craft-profile.operation-failed');
}
