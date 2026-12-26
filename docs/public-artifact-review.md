# Public anchor artifact review

This is the required exact field review before any real suite checkpoint may be committed to the public anchor repository. It describes version-2 canonical serializers and the artifacts currently present on `pcw-suite-anchor`.

## Commitment decision

Version 2 uses a deterministic per-target Merkle tree, not one flat checkpoint digest. PCW must be able to prove one plugin's audit or release state to a client, Plugin Store reviewer, or security reviewer without disclosing the other suite targets. Retrofitting selective disclosure later would require another versioned commitment contract.

## Exact public records

The head contains only:

- `version`
- `sequence`
- `publicationDigest`

Each publication contains only:

- `version`, `format`, `sequence`, and `previousPublicationDigest`
- opaque `storeCommitment`
- `checkpointCommitment`, containing an opaque `checkpointDigest` and target-tree `algorithm`, `rootDigest`, and `treeSize`
- trust-policy `id`, `generation`, and `digest`
- the complete compact anchor and its digest

The compact anchor repeats those opaque store/checkpoint/policy commitments, identifies the Ed25519 signer by algorithm and key ID, states exact policy role, non-production purpose and expiry, and carries the base64 signature.

Each public policy contains only:

- `version`, `format`, `id`, and `generation`
- public key rows containing algorithm, key ID, expiry, public key bytes, purpose, roles, and active/revoked status

The publication directory contains only canonical head, publication, and policy files. Provider receipts are not canonical public records.

## Deliberately absent

The public serializers contain no plugin handle or Composer package, target/workflow/claim/run ID, Git snapshot, file or workspace path, store ID, ledger count/head, private checkpoint payload, lifecycle record, private key, command output, or run timestamp.

The residual public exposure is publication cadence and ordering, target-tree size, opaque digest correlation, and public signer-policy lifecycle including purpose and expiry. A selectively disclosed proof later reveals only the chosen target leaf and its inclusion path; it does not reveal other targets and does not prove non-inclusion.

## Current repository state

The public anchor branch already contains a two-entry synthetic mechanics chain, not merely a README. Both entries have tree size one and use expiring `non-production-pilot` Ed25519 policies; the second policy revokes the genesis key. They contain no real suite checkpoint, plugin domain claim, or production key.

No real checkpoint may be published unless its exact canonical head, publication, policy, and intended selective proof have first passed this same field-level and sentinel-based privacy review.
