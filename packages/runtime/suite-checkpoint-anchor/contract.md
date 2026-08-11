# Suite Checkpoint Anchor Contract

## Exact trust boundary

This additive version-1 contract authenticates one exact portable suite-store version-2 checkpoint. It does not change the suite-store format or ledger semantics.

The signed subject contains the portable caller-selected `storeId`; the complete canonical suite-store manifest digest derived again from `createStoreManifest(storeId)`; the complete canonical checkpoint, including manifest digest, ledger event count and head, and every sorted target, claim, and run head; the checkpoint digest recomputed from that complete checkpoint; and the exact immutable trust-policy ID, generation, and externally supplied expected digest.

Signing and verification recompute every relationship. The explicit store ID must derive the checkpoint's store digest, and the complete checkpoint must derive the externally supplied expected checkpoint digest. A recorded field is never its own authority.

## Trust policy and key lifecycle

The policy format is `proof-carrying-workflows.suite-checkpoint-anchor-trust-policy`, version `1`. Each canonical Ed25519 public key has the exact role `suite-store-checkpoint-anchor` and status `active` or `revoked`. Key order is a semantic set sorted by derived key ID. Unknown fields, duplicate IDs, caller-assigned key IDs, noncanonical public keys, other algorithms, other roles, and other statuses reject.

The policy digest uses the domain `proof-carrying-workflows.suite-checkpoint-anchor-trust-policy-content`. Signing and verification require the expected policy digest as a separate caller input. A policy or key stored only beside the suite store cannot authorize itself.

Rotation or revocation creates another immutable externally distributed policy, normally at a higher generation. The library does not discover, select, rank, or call any policy latest/current. A same-ID and same-generation replacement still has a different digest and rejects against the retained digest.

Verification has two explicit caller contexts. `external-selection` means only that the caller explicitly selected the supplied policy and digest for this verification. `archived` means only that the signature validates under the explicitly supplied archived policy and digest. Both return `policyCurrentness: "not-asserted"`. Archived verification does not prove the key was trusted when the signature was made, that the signature predates revocation, or that the archived policy was ever current. There is no trusted time.

## Verification and capabilities

Offline verification requires the retained anchor, the exact retained portable checkpoint and separately retained expected checkpoint digest, the exact externally supplied policy and separately retained expected policy digest, and the explicit policy context. It validates complete records, reconstructs the subject, authorizes the exact active role key, and verifies the domain-separated Ed25519 signature. It does not open the suite store, inspect a target, use Git, launch a process, or access a network. A later valid checkpoint fails against an older expected checkpoint digest. The verifier never guesses a store head.

The default, `./contracts`, and `./verification` entries accept only portable records and public verification material. In-memory private-key signing exists only at `./signing`. The separate `./external-signing` capability gives an asynchronous caller-owned signer only a copied exact domain-separated preimage and frozen public metadata. It requires an externally supplied expected signer key ID and verifies the returned 64-byte Ed25519 signature against that active policy key before emitting the unchanged version-1 anchor. Callback causes, stacks, paths, preimages, and arbitrary diagnostics never enter public errors. No entry serializes a private key, and this package has no filesystem, process-launch, Git, target, or network capability.

## Non-claims

An accepted anchor proves only that an active key under the explicitly supplied policy signed the exact internally consistent suite checkpoint presented to verification. It does not prove any domain claim true or current, authenticate historical workflow actors, prove signing time, prevent target or store edits, make later store state tamper-proof, select current policy, resist rollback of the caller's external inputs, establish approval or publication authority, or provide key custody, HSM/KMS, transparency, or multi-party authorization.
