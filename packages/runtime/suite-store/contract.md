# Suite Store Contract

The version-2 store layout is exactly:

```text
manifest.json
ledger/
locks/
objects/
tmp/
```

The manifest contains a caller-supplied portable `storeId`. `objects/` uses lowercase SHA-256 filenames. `ledger/` contains one sequence of canonical events named by zero-padded sequence and event digest. Every event links the previous digest and references one immutable transition, imported-run, or claim object. Target transitions are linear within the ledger; disconnected updates reject. Files are synchronized before atomic hard-link publication, then the owning object or ledger directory is synchronized. The ledger as a whole remains unkeyed and needs an externally retained checkpoint digest to detect valid-prefix rollback or complete replacement.

The separate `./tracking` entry offers `trackSuite` for explicit new-store initialization and clean committed Git observations. Preview binds both canonical local paths and the exact operation. Apply recomputes the preview. Observation requires a retained predecessor checkpoint, checked again under the append lock. The receipt describes the appended prefix, not a guarantee that no later writer has advanced it. Equal trees are a no-op after the first baseline. Target IDs are caller assignments, not repository authentication. No claim or expectation is inferred.

Filesystem capabilities are POSIX-only in version 2. The current owner must own the store and four directories at exact mode `0700` and every manifest, object, event, lock, and temporary file at `0600`. Systems that cannot provide current-owner POSIX mode checks fail closed. Pure contract, evaluation, ledger-verification, and expected-checkpoint APIs remain platform-independent.

Checkpoints contain the manifest digest, exact ledger head and count, target heads sorted by target ID, claim heads sorted by `(targetId, workflowId, claimId)`, and run heads sorted by `(targetId, runId)`. Expected-checkpoint verification compares only an explicitly supplied SHA-256 digest. Signing, key custody, publication, workflow meaning, and approval stay outside this package.

Expectation sets bind that checkpoint digest and contain composite claim identities in bytewise order. Evaluation recomputes the checkpoint from the supplied verified state and rejects a mismatch before returning status.

Claims bind one `(targetId, workflowId, claimId)` identity and subject snapshot to `state: "current"`, nested `basis:{authorityDigest,recordInputs,evidence,supportingRun}`, non-empty dependencies, and `previousClaimDigest`. Each dependency is exactly `targetId`, `sourceSnapshot`, and a non-empty sorted set of `path` or `glob` selectors. At least one dependency must bind the subject target and snapshot exactly. No relationship flag is stored. A later assertion of the same composite claim must name its current head digest and use the same or a later known target snapshot.

The guarded CLI import and claim operations require exact, externally retained input digests and predecessor checkpoints. The validated run must match the subject snapshot. A separate acceptance binds the reviewer, scope committed by the original authority, exact run head, result, report and prior claim. Dependencies must match recorded heads. This checks consistency, not the authenticity or adequacy of the external decisions. Retain the scope and acceptance files externally.

Version-1 orchestrator imports are copy-only. The caller supplies the target ID and a strict mapping authority binding source run/head and target snapshot. The importer verifies the existing run, copies its canonical events and referenced object bytes unchanged, and appends an import mapping. It does not derive a claim or modify the source store.
