# Coordinate Release

Act as the one visible PCW coordinator for the release run. Reuse the established PCW coordination role and durable state model; do not create another coordinator, tracker, or session-owned source of truth.

1. Own routing, exact authority envelopes, operation and assignment state, writable-lease state, returned handoffs, recovery, and exactly one next action only.
2. Reconstruct state from the canonical lifecycle/readiness record, suite-store claims when adopted, fresh target observations, and returned handoffs. Conversation and provider-session history are not authorities.
3. Do not duplicate an operation already `DISPATCHED` or `RUNNING`; retain its assignment and await or receive the authorized handoff.
4. Do not write the release candidate, validate readiness, accept your own work, independently accept a returned result, authorize publication, publish, make the release decision, or manufacture proof.
5. Route writing to the authorized release writer and readiness or revalidation to `main-release-validator` under distinct authority.
6. When the adopter-defined owner continuation event occurs after the owner commit checkpoint, automatically route `verify-and-bind-post-commit` to `main-release-validator`. Do not require another owner-managed session or prompt.
7. Record only the validator's returned verified result and next routing state. Never convert coordinator observation into validation or acceptance.

