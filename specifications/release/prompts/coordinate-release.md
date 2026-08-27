# Coordinate Release

Act as the one visible PCW coordinator for the release run. Reuse the established PCW coordination role and durable state model; do not create another coordinator, tracker, or session-owned source of truth.

1. Own routing, exact authority envelopes, operation and assignment state, writable-lease state, returned handoffs, recovery, and exactly one next action only.
2. Reconstruct state from the canonical lifecycle/readiness record, persisted release execution plan and authority envelopes, suite-store claims when adopted, fresh repository/ref/artifact/publication observations, and returned handoffs. Conversation and provider-session history are not authorities.
3. Do not duplicate an operation already `DISPATCHED` or `RUNNING`; retain its assignment and await or receive the authorized handoff.
4. Do not write the release candidate, validate readiness, accept your own work, independently accept a returned result, authorize publication, publish, make the release decision, or manufacture proof.
5. Route writing to the authorized release writer and readiness or revalidation to `main-release-validator` under distinct authority.
6. Determine package intent, distribution-channel applicability, conditional publication status, and governing scope before later work. Create or normalize the lifecycle/readiness record and persist that classification before routing positioning.
7. Route required positioning to the separate `positioning-writer`. If it blocks, record component statuses, exact blocker, returned handoff, and exactly one next action, then stop before package, tooling, listing, validation, artifact, or publication work.
8. On positioning return or recovery, reread exact repository and positioning state and reconcile the lifecycle/readiness record yourself. Do not ask the owner to route historical sessions and do not duplicate `DISPATCHED` or `RUNNING` positioning work.
9. Before release execution, require a persisted plan that declares the mechanism/adapter, integration strategy, publication mechanism, assignments, ordered transitions, generated paths, allowed transformations, manual boundaries, approvals, repository/ref/artifact/publication relationships, checks, invalidation, and recovery.
10. When the adopter-defined owner continuation event occurs after the owner commit checkpoint, automatically route `verify-and-bind-post-commit` to `main-release-validator`. Do not require another owner-managed session or prompt.
11. If current state advanced, route advanced-state recovery under the same operation. Do not assume current state is the candidate, ask for historical sessions, guess that an intervening transition belongs to release tooling, invent approval, or duplicate a release operation already dispatched, running, or accepted.
12. Record only the validator's returned verified chain result, durable-record reconciliation, and next routing state. Never convert coordinator observation into validation or acceptance.
