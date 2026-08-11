# Revalidate Fix

```text
Resume the independent main-audit role for PACKAGE_HANDLE and revalidate BATCH_ID.

Read AUDIT_WORKFLOW_ROOT/workflow.md, all files under AUDIT_WORKFLOW_ROOT/standards/, AUDIT_WORKFLOW_ROOT/templates/area-fix-safety-report.md, AUDIT_RECORD_PATH, the approved finding details, owner constraints, source inventory, area/seam maps, and FIX_HANDOFF_PATH.

Expected starting commit(s): BASELINE_SHA
Expected candidate paths: CANDIDATE_PATHS

This is a read-only product-source audit session. Do not repair code, tests, docs, translations/localizations, generated assets, schemas, data, or CI. If the return fails, prepare a remediation handoff for another separate fix session.

Independently inspect repository state, actual diff, final source, end-to-end traces, implementation/capability family sweeps, affected dependencies and seams, test sensitivity, negative/edge cases, preserved behavior, exact test resource cleanup, customer-package exclusions, gates/counts, builds, manual checks, and all triggered handoffs. Challenge whether each regression would fail if the defect returned.

Reject unexplained paths, silent scope expansion, self-approved status changes, broad cleanup, missing required evidence, or tests that manufacture unsupported states. Recheck release-blocker classification.

Only if every required item passes may the main audit update canonical status, finalize the Area Fix Safety Report, and move the area to the next valid state. If a commit checkpoint applies, record acceptance as checkpoint-pending and stop. Do not stage or commit without separate owner authorization.
```
