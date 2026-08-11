# Suite Checkpoint Anchor

This private Node.js 22+ package adds a vendor-neutral Ed25519 external anchor for one exact portable suite-store checkpoint. It preserves all existing suite-store and authenticated-provenance formats and uses a distinct role and policy domain.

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
