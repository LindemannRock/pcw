/** @copyright Copyright (c) 2026 LindemannRock */
const ERROR_MESSAGES = Object.freeze({
  'adapter.argument-invalid': 'The capture input is invalid.',
  'adapter.change-duplicate': 'The repository transition contains a duplicate changed path.',
  'adapter.change-status-unknown': 'The repository transition contains an unsupported change status.',
  'adapter.change-status-unmerged': 'The repository transition contains an unmerged change status.',
  'adapter.change-type': 'The repository transition contains an unsupported type change.',
  'adapter.entry-gitlink': 'The repository contains an unsupported gitlink entry.',
  'adapter.entry-symlink': 'The repository contains an unsupported symbolic-link entry.',
  'adapter.entry-unsupported': 'The repository contains an unsupported entry type.',
  'adapter.git-failed': 'Git could not complete the capture operation.',
  'adapter.git-output-limit': 'Git capture output exceeded the configured limit.',
  'adapter.git-timeout': 'Git capture exceeded the configured runtime limit.',
  'adapter.object-format': 'The repository uses an unsupported object format.',
  'adapter.object-id': 'Git returned an invalid object identifier.',
  'adapter.path-duplicate': 'The repository tree contains a duplicate path.',
  'adapter.path-encoding': 'The repository contains a path that is not valid UTF-8.',
  'adapter.path-invalid': 'The repository contains a path outside the portable path contract.',
  'adapter.repository-unavailable': 'The repository is unavailable or invalid.',
  'adapter.revision-unresolved': 'A revision could not be resolved to a commit.',
  'adapter.transition-inconsistent': 'Git returned an inconsistent repository transition.',
  'adapter.worktree-assume-unchanged': 'The index contains an assume-unchanged entry.',
  'adapter.worktree-bare': 'Working-tree capture requires a normal repository checkout.',
  'adapter.worktree-byte-limit': 'Working-tree capture exceeded the configured hashed-byte limit.',
  'adapter.worktree-entry-limit': 'Working-tree capture exceeded the configured changed-entry limit.',
  'adapter.worktree-nonregular': 'The working tree contains an unsupported non-regular entry.',
  'adapter.worktree-root-required': 'Select the Git worktree root.',
  'adapter.worktree-skip-worktree': 'The index contains a skip-worktree or sparse entry.',
  'adapter.worktree-unstable': 'The working tree changed during capture.',
});

/**
 * Structured, portable adapter failure. Messages never include process-local
 * paths, caller revisions, Git stderr, command arguments, or environment data.
 */
export class GitAdapterError extends Error {
  constructor(code) {
    const message = ERROR_MESSAGES[code] ?? ERROR_MESSAGES['adapter.git-failed'];
    super(message);
    this.name = 'GitAdapterError';
    this.code = Object.hasOwn(ERROR_MESSAGES, code) ? code : 'adapter.git-failed';
  }

  toJSON() {
    return {code: this.code, message: this.message};
  }
}

export function asGitAdapterError(error) {
  return error instanceof GitAdapterError ? error : new GitAdapterError('adapter.git-failed');
}
