# Authenticated Evidence-Runner Provenance

This private Node.js 22+ prototype adds one Ed25519 evidence-runner attestation to the existing linked-proof bundle. Its offline verifier requires both the externally retained linked-authority digest and an externally selected immutable trust-policy digest. It uses declared evidence, kernel, and linked-proof package dependencies, while its verification library has no repository, command, filesystem, or network capability.

The default export remains the unchanged version-1 evidence-runner contract. The additive `./runtime-v2` entry point defines a separate `external-runtime-runner` role, policy format, subject, attestation, and verifier for the generic [external-runtime package](../external-runtime/). Version-1 policies and `evidence-runner` keys cannot authorize that role, and the version-2 API does not reinterpret version-1 evidence fields.

The additive `./keys` entry exposes only canonical Ed25519 public-key parsing, record, and derived-ID primitives for outer contracts with their own distinct roles. It does not accept private keys or grant evidence/runtime authority.

The exact positive claim is deliberately narrow:

> A holder of the private key corresponding to a key explicitly authorized as an `evidence-runner` by the externally anchored policy signed the exact internally valid evidence artifact, composite linked-authority digest, declared plan commitment, repository endpoints, and evidence-record set presented to verification.

The signature prevents replacement of that subject by a party that lacks the authorized private key. It does not prove that a command ran, that the records are truthful, that a trusted runner is uncompromised, that a private key was safely held, that an owner has a particular real-world identity, or that a workflow is approved or closed.

## Public API

```js
import {
  computeTrustPolicyDigest,
  createEvidenceAttestation,
  keyIdFromPublicKey,
  publicKeyRecordFromKey,
  verifyEvidenceAttestation,
  verifyLinkedProofWithEvidenceAttestation,
} from '@proof-carrying-workflows/authenticated-provenance';

const trustPolicy = {
  version: '1',
  format: 'proof-carrying-workflows.evidence-runner-trust-policy',
  id: 'policy:production-runners',
  generation: 3,
  keys: [{
    keyId: keyIdFromPublicKey(publicKey),
    algorithm: 'ed25519',
    publicKey: publicKeyRecordFromKey(publicKey),
    roles: ['evidence-runner'],
    status: 'active',
  }],
};

// Retain this through an external authority channel. Never derive the expected
// value from an attestation or another artifact during verification.
const expectedTrustPolicyDigest = computeTrustPolicyDigest(trustPolicy);

const evidenceAttestation = createEvidenceAttestation({
  version: '1',
  evidenceArtifact,
  expectedLinkedAuthorityDigest,
  trustPolicy,
  expectedTrustPolicyDigest,
  privateKey,
});

const result = verifyLinkedProofWithEvidenceAttestation({
  linkedProofBundle,
  evidenceAttestation,
}, {
  expectedLinkedAuthorityDigest,
  trustPolicy,
  expectedTrustPolicyDigest,
});
```

Signing accepts only an in-memory Node `KeyObject` containing an Ed25519 private key. The package intentionally has no signing CLI, key-file loader, secret store, key generator, signer callback, KMS client, or signer daemon. An integration owns private-key loading and custody. Portable policies, attestations, verification results, errors, and command output contain public material only.

`verifyEvidenceAttestation` validates the artifact, recomputes the complete signed subject, anchors the supplied policy to the mandatory expected digest, checks current authorization of the signing key, and verifies the signature. `verifyLinkedProofWithEvidenceAttestation` first invokes the existing linked-proof verifier with the external linked-authority digest, then verifies the evidence attestation against that bundle's exact embedded evidence artifact.

The signature authenticates the evidence subject, not the complete evaluation artifact or linked-proof bundle digest. Another internally valid evaluation/bundle may reuse the same attestation if all signed subject fields stay identical; those enclosing records remain structurally verified rather than runner-signed. See the threat model for this explicit boundary.

The combined verification result keeps these facts separate:

- `linkedProofStructurallyValid`;
- `attestationValid`;
- `signatureValid`;
- `policyAuthorized`; and
- `evaluationDecision`, which remains either `accept` or `reject`.

It never returns a global `trusted` or `approved` flag. A structurally valid bundle whose evidence subject is correctly signed by a policy-authorized key can contain an evaluation decision of `reject`.

## Trust bootstrap

The caller must obtain the immutable policy and its exact SHA-256 digest through an authority channel outside this package. A policy ID, generation, public key, or digest declared by an attestation cannot bootstrap its own trust. Verification always recomputes the supplied policy digest and compares it with the externally supplied expected value.

This package answers neither “who should be trusted?” nor “which policy is current?” It only applies the caller's explicit selection. Distribution of current policy anchors, rollback protection, owner identity, and authority-channel security remain external responsibilities.

See [contract.md](contract.md), [key-lifecycle.md](key-lifecycle.md), and [threat-model.md](threat-model.md) for the complete version-1 boundary.

## Verify-only command line

```sh
node src/verify-cli.mjs \
  --bundle linked-proof.json \
  --attestation evidence-attestation.json \
  --trust-policy trust-policy.json \
  --expected-linked-authority-digest sha256:... \
  --expected-trust-policy-digest sha256:...
```

Every flag is required exactly once. The command reads only those inputs, writes canonical JSON only to stdout, keeps stderr empty, and exits `0` when the linked proof is structurally valid and its exact evidence subject has a valid policy-authorized attestation, regardless of whether the evaluation decision is `accept` or `reject`. Invalid invocation, input, linkage, policy, or signature exits `2` with a stable redacted JSON error.

## Current boundary

Version 1 uses only Ed25519 through Node's `crypto.sign(null, ...)` and `crypto.verify(null, ...)`. Ed25519 signing is deterministic, so identical semantic subject, policy, and key produce byte-identical attestations. There is no CA, multi-signature quorum, transparency log, trusted timestamp, HSM/KMS integration, remote signing protocol, policy registry, incident-response system, or standalone release. The package is private and unpublished; no license or publication-readiness claim is made.
