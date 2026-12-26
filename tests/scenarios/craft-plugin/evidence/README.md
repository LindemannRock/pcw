# Synthetic Craft plugin evidence validation

This package exercises one disposable independent Git repository and one fixture-only candidate-file recipe through external anchor validation, orchestration, authorized source/test changes, candidate commitment checks, evidence execution, composition, linked proof, in-memory Ed25519 attestation, distinct validation, technical lifecycle validation, offline store verification, and a simulated external-retention comparison kept only in harness memory. That comparison demonstrates the interface but is not a genuine durable external anchor.

It owns that multi-package vertical only. Resolution, raw-plan, anchor-input, and binding invariants are tested by `@proof-carrying-workflows/craft-plugin-evidence` itself; they are not duplicated here.

The validator receives independently retained expected execution-authority, linked-authority, trust-policy, generated run-ID, and run-authority records. It never derives an expected authority digest from the submitted handoff. After submission, it verifies the stored result digest and size, checks the verified orchestrator store's authority-object reference against the canonical retained run authority, and then revalidates the submitted binding and candidate commitments. A self-consistent replacement handoff therefore reaches technical `validation-rejected` against Authority A rather than becoming its own authority.

Ordinary nonzero check exit is valid evidence and produces a kernel evaluation rejection. Runner failures such as timeout, overflow, executable drift, candidate drift, or interruption produce no successful evidence result; the harness interrupts an active run where possible and always removes its temporary repository and store.

The harness never selects or executes DDEV, Act, Composer, PHP, Docker, or a real plugin. It proves only the current local POSIX candidate-file vertical. It does not prove audit closure, owner approval, identity, Base authority, DDEV/Act runtime provenance, hostile-check containment, filesystem locking, or history immutability without a separately retained head.
