/** @copyright Copyright (c) 2026 LindemannRock */
export class GitHubRepositoryCustodyError extends Error {
  constructor(code) {
    super(code);
    this.name = 'GitHubRepositoryCustodyError';
    this.code = code;
  }
}

export function asGitHubRepositoryCustodyError(error, fallback = 'github-custody.input-invalid') {
  if (error instanceof GitHubRepositoryCustodyError) return error;
  return new GitHubRepositoryCustodyError(fallback);
}
