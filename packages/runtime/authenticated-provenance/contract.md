# Version 1 Attestation Contract

This document remains the unchanged version-1 `evidence-runner` contract. The additive `./runtime-v2` entry point uses version `2`, the separate `proof-carrying-workflows.external-runtime-runner-trust-policy` format, and the exact `external-runtime-runner` role. Neither contract accepts the other's version, policy format, role, subject, or attestation as a union or fallback. The runtime-v2 subject is documented by the neighboring [external-runtime package](../external-runtime/README.md).

## Trust policy

An exact policy has these fields:

```text
version: "1"
format: "proof-carrying-workflows.evidence-runner-trust-policy"
id: portable identifier
generation: positive safe integer
keys: non-empty semantic set
  keyId: derived from canonical public-key bytes
  algorithm: "ed25519"
  publicKey
    format: "spki-der-base64url"
    value: canonical unpadded base64url
  roles: ["evidence-runner"]
  status: "active" | "revoked"
```

Unknown or missing fields reject at every level. Version 1 has one finite role, so its roles array is exactly `evidence-runner`. Key input order is not semantic; canonical policy serialization sorts keys by derived key ID. Duplicate IDs reject.

The public-key bytes must parse as an Ed25519 DER SPKI key and re-export to exactly the supplied bytes. Decoding and re-encoding must reproduce the unpadded base64url value. The key ID is derived from SHA-256 over a versioned, domain-separated prefix plus those exact DER bytes; callers cannot assign it. Signing derives the public key from the supplied private `KeyObject` and requires byte-for-byte agreement with an active policy entry.

The policy digest is SHA-256 over the stable JSON serialization of:

```text
version: "1"
format: "proof-carrying-workflows.evidence-runner-trust-policy-content"
policy: canonical complete policy
```

The expected digest is mandatory external input to signing and verification. The attestation's policy reference is checked against it but is never a fallback trust anchor.

## Attestation

An exact attestation has these fields:

```text
version: "1"
format: "proof-carrying-workflows.evidence-runner-attestation"
subject
  evidenceArtifactDigest
  linkedAuthorityDigest
  authorizationId
  evidencePlan
    id
    fullPlanDigest
  repositoryState
    version
    baselineSnapshot
    resultSnapshot
  evidenceRecordSetDigest
signer
  keyId
  role: "evidence-runner"
  algorithm: "ed25519"
  trustPolicy
    id
    generation
    digest
signature
  encoding: "base64url"
  value
```

The evidence verifier must first accept the complete supplied evidence artifact. Every subject field is recomputed from that artifact and the externally supplied composite linked-authority digest. The record-set digest uses the accepted linked-proof record-set contract. The verifier never trusts a recorded subject summary without recomputation.

The signature value is exactly 64 Ed25519 bytes encoded as canonical unpadded base64url. Its versioned, domain-separated UTF-8 preimage is the kernel's newline-terminated stable JSON serialization of:

```text
version: "1"
format: "proof-carrying-workflows.evidence-runner-attestation-signature-content"
attestation
  version
  format
  subject
  signer
  signature
    encoding
```

This includes every semantic attestation field except the signature value itself. Changing the artifact, authority, authorization, plan, repository endpoint, record set, signer, policy reference, algorithm, role, or encoding invalidates verification.

## Linked proof with an evidence attestation

Combined verification proceeds in this order:

1. Verify the complete linked-proof bundle against the externally supplied composite linked-authority digest.
2. Use the bundle's complete embedded evidence artifact as attestation input.
3. Verify that artifact internally and recompute the signed subject.
4. Verify the complete externally supplied policy against its externally supplied expected digest.
5. Require the signer key to be active and authorized for `evidence-runner` in that policy.
6. Verify the Ed25519 signature.
7. Require the authenticated artifact digest to equal the linked bundle's recomputed evidence-artifact linkage digest.

The evaluation decision is preserved as data. These checks do not grant workflow authority, approval, readiness, currentness, closure, or publication permission.

Version 1 is an evidence-runner attestation, not a whole-bundle or evaluator attestation. The complete evaluation artifact and linked-proof bundle digest are protected by unkeyed structural integrity and external authority linkage, but they are not part of the signed subject and have no signed producer provenance. An alternate internally valid bundle can reuse the attestation when every signed evidence-subject field remains identical. Evaluator identity, claims, capture provenance beyond the signed repository endpoints, and the evaluation result must be interpreted as structurally linked data, not as runner-authenticated content. Evaluator or bundle signing and a future multi-party envelope require distinct roles and keys; the evidence-runner key must not silently acquire that authority.

## Canonicalization and errors

All portable records use recursively key-sorted, newline-terminated stable JSON. Arrays retain contract order except the policy key semantic set, which is sorted by key ID. Unknown, missing, legacy, noncanonical, malformed, or contradictory values reject. Errors expose only stable codes and generic messages; they do not include keys, signatures, input paths, artifacts, stacks, or parser diagnostics.
