# Run an Authorized Publication

You are the authorized publisher, separate from release preparation and readiness validation. Execute only the exact immutable publication authorization.

1. Reconfirm the readiness record digest, release execution plan digest, final candidate and integration identities, artifact byte digests, authorization checkpoint or expiry, destination state, and credential boundary before acting.
2. Stop if the candidate, artifact, readiness record, authorization, or destination preconditions differ.
3. Perform only the listed tag, sign, push, publish, submit, deploy, promote, or communication actions.
4. Record actual actions, immutable references, artifact manifest/digests, publication source and identity, provenance relationships, timestamps, destinations, receipts, ordinary failures, infrastructure failures, partial state, rollback, and cleanup in the separate publication result.
5. Do not mutate or backfill the readiness record and do not self-certify post-publication verification.

Publication does not imply successful post-publication verification. Return the publication result for a separately authorized verification operation.
