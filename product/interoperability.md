# Prior-Art Interoperability Decision

This document records how Proof-Carrying Workflows relates to in-toto, Sigstore/Rekor, and The Update Framework (TUF). The decision is layering: none of these systems replaces PCW's authority, currentness, suite-store, or workflow contracts, and PCW must not reinterpret their guarantees as domain approval.

## Decision summary

| System | PCW decision | Intended boundary | Not equivalent to |
| --- | --- | --- | --- |
| in-toto Attestation Framework | Adopt as an optional, versioned interchange projection | Wrap a verified PCW public publication or selective target proof in an in-toto Statement and DSSE-compatible envelope for external tooling | PCW's canonical record, native signature, authority, currentness decision, or custody chain |
| Sigstore/Rekor | Adopt as the preferred next independently operated public witness | Log a separately compatible signature over the exact compact public publication bytes or their domain-separated digest and retain an offline-verifiable Sigstore bundle | Private store durability, policy distribution, domain truth, trusted execution, or certification |
| TUF | Defer implementation; retain as the model for later trusted distribution | Distribute current PCW trust policies, expected anchor heads, and eventually released PCW artifacts with root/targets/snapshot/timestamp roles | A transparency log, append-only claim ledger, execution-evidence format, or backup system |

The protected public GitHub anchor remains useful protected replication and public witnessing, but it is operated by the same account as the source system. Rekor is the selected next investigation for an independently operated append-only witness. The suite store and private records still require separate backup and restore systems; neither GitHub nor Rekor reconstructs private bytes from a digest.

## in-toto: interchange, not a second authority

The [in-toto Statement v1 specification](https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md) binds immutable subjects by digest to an explicitly typed predicate. The [Envelope specification](https://github.com/in-toto/attestation/blob/main/spec/v1/envelope.md) recommends DSSE and requires consumers to trust the authenticated `predicateType`, not an unauthenticated filename or media-type hint. These layers are a good vendor-neutral transport for a PCW result, but they do not define PCW's workflow meaning.

A future bridge may introduce a versioned PCW predicate and deterministic exporter/verifier with these rules:

- input is an already verified compact public publication or an already verified selective target proof;
- the Statement subject digest identifies the exact immutable public PCW artifact being projected;
- the predicate retains the PCW format/version, publication digest, policy reference, and verification context without copying private checkpoint data;
- DSSE authentication is a separate outer signature contract and never reuses or reinterprets PCW's native signature preimage;
- importing an in-toto envelope requires both envelope verification and ordinary PCW verification; neither verifier substitutes for the other;
- export/import cannot grant authority, make a technical result current, or issue workflow closure.

The existing in-toto Link predicate describes a software-supply-chain step and its materials/products/command/byproducts. PCW's suite checkpoint is not such a step, so it will not be mislabeled as a Link. A PCW-specific predicate is a new versioned interoperability format and requires deterministic round-trip and substitution tests before any interoperability claim is made.

## Rekor: independently operated witness

[Rekor](https://docs.sigstore.dev/logging/overview/) provides a public transparency log, inclusion proofs, and log-integrity verification. The [Sigstore bundle format](https://docs.sigstore.dev/about/bundle/) can retain transparency-log verification material for later offline verification. This addresses a different threat from the same-account protected Git repository: a separately operated log can witness that a particular signed commitment existed in its history.

The selected future bridge will:

- submit only the compact public publication bytes or a domain-separated digest of those exact bytes, never the private checkpoint, store, selective proof for an undisclosed target, or lifecycle record;
- use an explicit Sigstore-compatible signing/bundle contract outside the unchanged PCW public-anchor-v2 signature contract;
- verify the submitted artifact, signature, public key or certificate, log entry, inclusion promise/proof, log identity, and returned bundle against separately pinned inputs;
- retain the complete offline-verifiable bundle alongside the PCW publication digest;
- report log inclusion and witnessed time only at their exact verified meanings, without claiming policy currentness, rollback resistance for the private store, domain currentness, or certification;
- fail closed on unsupported Rekor generation, entry type, algorithm, log key, or incomplete offline material.

The algorithm boundary matters. The current PCW pilot signs its native anchor with pure Ed25519. Rekor v2's published client design supports `hashedrekord` and states that a DSSE construction using a signing algorithm without an externalized prehash, including pure Ed25519, cannot be used under that construction. Therefore a Rekor adapter must not relabel or directly reuse the native PCW signature as a DSSE/hashedrekord signature. It needs a separately versioned Sigstore-compatible witness signature and verification contract. P-256 remains deferred for the PCW anchor itself; choosing a Sigstore witness identity or algorithm is a separate future decision and does not silently expand anchor-v2.

No real Rekor submission is authorized by this decision. The next implementation step is an injected/offline adapter prototype followed by an explicit privacy review and opt-in public-log pilot.

## TUF: trusted distribution, not transparency

The [TUF specification](https://theupdateframework.github.io/specification/v1.0.28/) separates root, targets, snapshot, and timestamp responsibilities and defines client handling for key rotation, expiry, rollback, freeze, and repository-consistency failures. Those are the right concepts for distributing which PCW policy and expected anchor head a verifier should currently trust.

TUF is not an append-only transparency log and will not host PCW publications, suite-store objects, runs, claims, or evidence. A later distribution milestone may use a maintained TUF implementation to publish:

- PCW trust policies and their immutable digests;
- expected public-anchor heads;
- released PCW packages, profiles, and workflow catalogs;
- delegated adopter or product policy where an explicit trust model warrants it.

That milestone requires an out-of-band trusted-root bootstrap, role/key ownership, threshold decisions, expiry policy, trusted-time assumptions, recovery, and client persistence. PCW's current policy generation/revocation fields and caller-supplied expected heads do not equal TUF freshness or rollback protection. Implementing an ad hoc subset would create a misleading second security protocol, so TUF integration is explicitly deferred until distribution ownership exists.

## Ordered interoperability roadmap

1. Preserve the current native PCW v2 publication and selective-proof contracts unchanged.
2. Specify and test a deterministic in-toto Statement/DSSE projection without authority elevation.
3. Specify an injected Rekor/Sigstore bundle adapter that is compatible with the selected live Rekor generation and keeps the witness signature separate from PCW anchor-v2.
4. Run privacy and offline-verification tests before requesting approval for a public-log pilot.
5. Introduce TUF only when PCW needs a maintained distribution channel for current policies, expected heads, or released artifacts.

These interoperability steps do not block the already gated local Docker, DDEV, and Act runtime pilots. They do block any claim that PCW has an independently operated transparency witness or rollback-resistant policy distribution today.
