# Version 1 Linkage Contract

The builder refuses to create a bundle unless the existing offline verifiers accept both embedded artifacts and all relationships below hold. The offline verifier repeats every check and recomputes every summary.

## Authority

1. The authorization is a complete strict version-1 kernel authorization record.
2. Its semantic-set arrays are normalized using the accepted composition ordering before hashing or comparison.
3. The authority input also contains exactly one evidence-plan summary with `id` and `fullPlanDigest`.
4. The composite authorization-and-plan preimage's computed SHA-256 digest equals the externally supplied expected digest.
5. The same external digest equals the digest recorded in the authority envelope and linkage summary.
6. The canonical authorization equals the evaluation input authorization.
7. The evidence artifact's plan ID and full-plan digest exactly equal the externally anchored plan summary.
8. The evidence plan authorization ID equals the authorization ID.

The authority session obtains the full digest of the authorized raw evidence plan, freezes the composite digest before execution, and retains it outside produced artifacts. The linked-proof helper consumes only the sanitized plan summary; it cannot receive or expose raw plan contents.

Changing the authorization or presenting an honestly labeled different plan—even one with the same authorization ID and check IDs—cannot satisfy verification against the original external composite digest. Supplying a new external digest is a distinct external authority action, not something the bundle can authorize for itself.

This is a declared-content invariant, not execution authentication. Because the evidence artifact is unkeyed and omits the raw plan, its verifier cannot recompute `plan.fullPlanDigest` or prove which plan ran. A party able to fabricate the artifact can relabel that field to the anchored digest, recompute all public unkeyed integrity fields, and produce a structurally valid bundle. The bundle then consistently describes the authorized plan, but the execution claim may be false. Raw plan commitment alone cannot close that gap; a future correction requires authenticated runner output or an equivalent trusted execution record plus an explicit trust policy and key lifecycle.

## Repository transition

The following baseline snapshots must be identical:

- authorization baseline;
- evidence plan baseline;
- evidence candidate baseline;
- evaluation repository baseline;
- evaluation change-set baseline; and
- recorded evaluation-transition baseline.

The complete evidence candidate repository state must equal the evaluation repository state. Its result snapshot must also equal the evaluation change-set result and recorded evaluation-transition result.

The existing evaluation-artifact verifier separately checks the captured provider envelope, complete change set, and replayed kernel result. Linked proof does not reacquire state and does not weaken that verifier.

## Evidence

The existing evidence verifier checks the plan summary, candidate state, each completed check, exact check order, result classifications, cleanup confirmation, record derivation, and artifact integrity. The linked-proof verifier then extracts the canonical records through that verifier and requires:

- every record is bound to the shared result snapshot;
- the evaluation input contains exactly those records;
- no record is missing or extra; and
- the normalized record arrays are equal, including IDs, results, and result snapshots.

The record-set digest summarizes that exact verified array. It is recomputed and never treated as a substitute for the records.

## Integrity and decision

The bundle integrity digest covers every top-level field except the integrity field itself, including both complete artifacts and every linkage summary. Verification checks bundle integrity, embedded integrity, semantic linkage, and recomputed summaries.

An evaluation decision of `reject` is a valid value in a valid bundle. Bundle `valid` states only that the embedded records are internally valid and linked to one externally anchored declared authority/plan commitment and transition. It does not authenticate execution or identity, establish trust, change the decision, or authorize lifecycle closure.

## Capability boundary

The in-memory builder and verifier use deterministic serialization, SHA-256, kernel validation, and the two existing offline artifact verifiers. They do not read files, inspect repositories, start processes, access a network, mutate source, or persist results. File reading exists only in thin command-line entry points.
