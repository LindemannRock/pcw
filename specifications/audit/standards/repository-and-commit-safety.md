# Repository and Commit Safety

## Baseline

For every participating repository, record:

- resolved root and whether it is standalone, nested, or part of a monorepo;
- current branch or detached state;
- `BASELINE_SHA`;
- staged, unstaged, and untracked paths;
- unrelated owner changes;
- expected writable paths for the current role.

Audit sessions do not require a globally clean workspace when unrelated work can be isolated. They must not modify, discard, stage, or absorb unrelated changes.

## Nested and shared repositories

- Run status, diff, and commit checks inside the repository owning the file.
- Do not force-add nested repository source to a parent repository.
- A change spanning repositories needs explicit approval for each repository and separate commit checkpoints unless the owner directs a coordinated atomic process.
- Shared-package fixes require contract evidence, representative consumer checks, release ordering, and renewed owner approval. A consumer-local divergence is not the default correction.

## Audit and fix write boundaries

Audit discovery/revalidation may write only declared audit records, inventories, and evidence. Fix sessions may write only approved product/test/handoff paths. Staging and committing require separate owner authorization.

If source moves after admission, the fix session reconfirms the finding. If the correction boundary changes materially, it stops before editing.

## Commit checkpoint evidence

After main-audit acceptance, verify:

- expected parent commit;
- exact commit identifier and subject;
- exact changed paths and diff statistics;
- absence of unrelated or next-area changes;
- any required patch/content hashes;
- clean audit-owned paths after commit;
- unchanged unrelated worktree paths;
- coordinated dependency commits and release order.

Do not use an uncommitted file hash as a final closure boundary for a multi-area, shared-package, or Full-mode change. A no-change area may bind to the current commit with an explicit no-change checkpoint.

Never rewrite or destructively clean owner history or worktree state to satisfy an audit checkpoint.
