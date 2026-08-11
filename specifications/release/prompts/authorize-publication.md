# Authorize Publication Separately

Use this operation only after an immutable readiness record exists for the exact final release candidate. The publication authority issuer freezes a new authorization naming the readiness record and digest, candidate identity, artifact IDs and byte digests, exact version/reference actions, channels and destinations, credential boundary, time boundary, evidence, rollback, cleanup, and stop conditions.

Readiness is a prerequisite, not publication authority. Do not reuse release-preparation authority, mutate the candidate or readiness record, or authorize any action not listed explicitly. A candidate mutation requires a new candidate identity and readiness decision before publication can be authorized.

Return the immutable authorization section of the publication record. Do not execute publication in the authority-issuing operation.
