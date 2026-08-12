# Suite Checkpoint Anchor

This private Node.js 22+ package adds a vendor-neutral Ed25519 external anchor for one exact portable suite-store checkpoint. It preserves all existing suite-store and authenticated-provenance formats and uses a distinct role and policy domain.

The additive public version-2 entries provide a privacy-safe commitment for public witnessing without changing or reinterpreting version 1. They sign the exact private checkpoint digest, an opaque store commitment, and an RFC-6962-style Merkle root over deterministic per-target leaves. A target inclusion proof can reveal one target's head, claims, and runs without revealing other targets. The public subject and publication never embed the store ID, ledger state, target/workflow/claim/run IDs, snapshots, or the full checkpoint.

Version 2 is deliberately limited to an Ed25519 `non-production-pilot` key. Its full public trust-policy key record carries a mandatory `notAfter`, and signing or verification requires independently supplied expected purpose, expected expiry, and evaluation time. PCW compares that caller time but does not supply or authenticate trusted time. P-256 is not accepted and requires a future versioned algorithm contract.

Pure contracts and offline verification are exported from the default entry. In-memory signing is available only from `@proof-carrying-workflows/suite-checkpoint-anchor/signing`. The explicit `./external-signing` capability accepts an asynchronous caller-owned signer without exposing private-key loading or provider behavior. There is no CLI or filesystem integration.

```js
import {
  computeSuiteCheckpointTrustPolicyDigest,
  verifySuiteCheckpointAnchor,
} from '@proof-carrying-workflows/suite-checkpoint-anchor';
import {createSuiteCheckpointAnchor} from '@proof-carrying-workflows/suite-checkpoint-anchor/signing';

const expectedTrustPolicyDigest = computeSuiteCheckpointTrustPolicyDigest(trustPolicy);
const anchor = createSuiteCheckpointAnchor({
  version: '1',
  storeId: 'plugin-suite',
  checkpoint,
  expectedCheckpointDigest,
  trustPolicy,
  expectedTrustPolicyDigest,
  privateKey,
});

const result = verifySuiteCheckpointAnchor(anchor, {
  storeId: 'plugin-suite',
  checkpoint,
  expectedCheckpointDigest,
  trustPolicy,
  expectedTrustPolicyDigest,
  policyContext: 'external-selection',
});
```

An external signer receives a copy of the exact domain-separated signature preimage plus frozen public metadata and must return exactly 64 Ed25519 signature bytes. PCW verifies those bytes against the explicitly selected active policy key before returning the unchanged version-1 anchor. Callback failures and invalid values are replaced with stable errors; callback diagnostics never cross the boundary.

The expected checkpoint and policy digests must arrive through independently retained external inputs. The returned result always states `policyCurrentness: "not-asserted"`. See [contract.md](contract.md) for rotation, archived-policy, capability, and non-claim boundaries.
