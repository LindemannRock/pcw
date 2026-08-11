# Verify Owner Commit

```text
Verify the owner commit checkpoint for PACKAGE_HANDLE / BATCH_ID as the main audit.

Read AUDIT_WORKFLOW_ROOT/workflow.md, AUDIT_WORKFLOW_ROOT/standards/repository-and-commit-safety.md, AUDIT_RECORD_PATH, the accepted Area Fix Safety Report, and the owner-provided commit information.

Expected parent(s): EXPECTED_PARENT_SHA
Expected accepted paths: EXPECTED_PATHS
Owner-provided commit(s): COMMIT_SHA
Expected unrelated worktree paths: UNRELATED_PATHS

This is read-only verification. Do not amend, reset, stage, commit, clean, or discard work.

For every affected repository, verify the exact parent/resulting commit, subject, paths, diff statistics, patch/content identity when recorded, absence of unrelated or next-area changes, and clean audit-owned paths after commit. Confirm nested repositories stayed in their owning repositories and shared-package dependency/release ordering is recorded.

If exact verification passes, update only the canonical audit record with the commit checkpoint and next handoff. If it fails, report the mismatch and stop; do not repair history or infer acceptance.
```
