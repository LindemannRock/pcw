# Threat Model and Non-Claims

## What version 1 resists

Given an authentic externally selected policy digest and an uncompromised authorized private key, verification detects:

- evidence-artifact replacement or rehashing;
- authority, plan, snapshot, or evidence-record substitution;
- linked-bundle substitution that changes the signed evidence subject, while
  the existing linked-proof verifier separately rejects bundle inconsistency;
- signer and policy-reference changes;
- malformed or noncanonical key and signature encodings;
- signatures made by a key absent from, revoked by, or unauthorized under the selected policy; and
- an attacker-supplied replacement policy when the caller retains the original expected policy digest.

This closes the known unkeyed linked-proof relabel-and-rehash path for attackers who do not possess an authorized private key. Public hashes alone can be recomputed; the Ed25519 signature cannot be replaced without that key.

The signature does not cover the complete evaluation artifact or linked-proof bundle digest. Those records have unkeyed structural integrity and external authority linkage, not signed producer provenance. A different internally valid evaluation artifact and rehashed bundle may reuse the same attestation when the signed evidence artifact, linked authority, plan commitment, repository endpoints, and evidence-record set are unchanged. For example, claim inputs and derived claim results may differ. The linked-proof verifier still checks the alternate bundle's internal structure and relationships, but the runner attestation does not authenticate evaluator identity, claims, capture provenance beyond the signed repository endpoints, the evaluation decision, or any other non-subject field. Evaluator/bundle signing or a multi-party envelope is a distinct future provenance layer with separate roles and keys.

## Trusted-runner truth boundary

A holder of an active authorized private key can sign a fabricated but internally valid evidence artifact. Its signature will verify. This is expected cryptographic behavior and a preserved regression test, not proof that the command ran or that recorded results are true.

Consequently, version 1 does not:

- prove command execution or trusted-computing state;
- make a malicious or compromised trusted runner honest;
- protect a private key or establish how it was used;
- identify a real-world owner beyond the externally selected policy;
- prove signing time or order events;
- discover the latest policy or prevent policy rollback;
- provide transparency, non-equivocation, or public audit publication;
- authorize a change, approve an evaluation, or close a workflow; or
- turn an evaluation `accept` decision into owner approval.

These boundaries require operational controls or future integrations such as isolated runners, carefully scoped keys, HSM/KMS custody, attested execution environments, transparent policy distribution, trusted timestamping, multi-signature policy, monitoring, and incident response. None is implemented or implied here.

## Trust bootstrap

Verification is only as strong as the channel that supplies the expected linked-authority digest and expected trust-policy digest. Deriving either expected value from the artifacts being verified is self-assertion, not authentication. This package deliberately has no trust-on-first-use or embedded-policy fallback.
