# Verify and Bind the Final Commit

Act as `main-release-validator`, independently from the coordinator and release writer. Use the frozen pre-commit candidate identity and fresh repository observation.

1. Discover the final commit, parent, subject, tree identity, complete changed-path set, and required final repository/index state without asking the owner for discoverable data.
2. Verify expected parent, exact NUL-safe path set, tree, mode, bytes, and canonical bounded binary-delta digest through the adopter's repository adapter.
3. Treat every mismatch as an exact rejection reason and proportionally invalidate only affected evidence or workflow dependencies.
4. Prove the validation did not mutate the release candidate or real index and that all validator-owned temporary state is removed on success, rejection, failure, and interruption.
5. Reuse only evidence whose declared dependencies remain unchanged.
6. After successful verification, record the verified binding in every applicable lifecycle/readiness record, record exactly one next action, and return the handoff to the coordinator.
7. Do not authorize publication, publish, or make a product release decision. The coordinator cannot manufacture or self-accept this proof.

