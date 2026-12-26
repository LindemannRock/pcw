# Suite-store governance validation

This private scenario consumes the generic suite store one way. It is not a profile, adapter, product registry, workflow authority, or shipped runtime, and it does not mirror suite-store contracts.

The self-smoke treats an explicitly supplied repository as portable target `pcw`. It accepts only exact commit IDs for an explicitly supplied historical baseline and current revision, requires the baseline to be an ancestor of the clean exact current `HEAD`, and fingerprints `HEAD`, the index, and worktree status before and after committed capture. It writes only to an external task-owned temporary store, registers four fixed historical/mechanics assertions, verifies simulated task-local checkpoint retention, evaluates one complete checkpoint-bound expectation set through the read-only entry, and removes the store after terminal verification. Portable records and output contain no repository or store path.

The four fixtures cover architecture, the workflow specification catalog, package boundaries, and the test baseline. They deliberately demonstrate a mixture of carry-forward and invalidation for a selected historical transition. Their names do not assert that the current repository is governed, audited, documented, localized, release-ready, approved, or certified. A successful report says only `mechanics-proven`, `domainCurrentness: not-asserted`, and `certification: not-issued`.

The historical fixture retains the original `product/`, `validation/scenarios/` and `scripts/` selectors. It cannot establish coverage for later edits under `docs/` or `tests/`. A current review needs a scope that includes the new paths.

The Base-fanout fixture creates independent deterministic disposable Base and consumer repositories. A consumer assertion binds exact self and cross-target dependencies. An unrelated Base commit carries it as current; a matching Base source commit invalidates it without a consumer change. Both targets are deleted before the final offline store evaluation. Generic missing/forked transition behavior remains covered by the owning suite-store package rather than being copied here.

Run the opt-in read-only self-smoke only from a clean checkout, with full exact commit IDs:

```bash
node tests/scenarios/suite-store-governance/src/self-smoke-cli.mjs \
  --repository /absolute/path/to/pcw \
  --baseline FULL_HISTORICAL_COMMIT_ID \
  --current FULL_CURRENT_HEAD_COMMIT_ID
```

The invocation path is process-local and never enters the report. The checkpoint digests retained during this scenario are simulated in task-local memory, not signed or durable external anchors. The scenario cannot resist a malicious store owner, authenticate actors, prevent target edits, recover an uncatchable interrupted store automatically, or establish any workflow's currentness. A dirty target, mismatched `HEAD`, path overlap, target mutation, substituted policy/checkpoint/expectations, interruption, or cleanup failure rejects without a success report.
