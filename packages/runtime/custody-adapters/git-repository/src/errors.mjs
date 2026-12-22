/** @copyright Copyright (c) 2026 LindemannRock */
const MESSAGES = Object.freeze({
  'git-custody.input-invalid': 'The Git custody publication input is invalid.',
  'git-custody.path-invalid': 'A Git custody repository path is invalid.',
  'git-custody.repository-overlap': 'The Git custody repositories overlap.',
  'git-custody.repository-unsafe': 'A Git custody repository is not a dedicated safe repository.',
});

export class GitRepositoryCustodyError extends Error {
  constructor(code) {
    const portableCode = Object.hasOwn(MESSAGES, code) ? code : 'git-custody.input-invalid';
    super(MESSAGES[portableCode]);
    this.name = 'GitRepositoryCustodyError';
    this.code = portableCode;
  }

  toJSON() {
    return {code: this.code, message: this.message};
  }
}

export function asGitRepositoryCustodyError(error, fallback = 'git-custody.input-invalid') {
  return error instanceof GitRepositoryCustodyError
    ? error
    : new GitRepositoryCustodyError(fallback);
}
