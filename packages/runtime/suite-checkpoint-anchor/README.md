# Suite Checkpoint Anchor

This private Node.js 22+ package adds a vendor-neutral Ed25519 external anchor for one exact portable suite-store checkpoint. It preserves all existing suite-store and authenticated-provenance formats and uses a distinct role and policy domain.

Pure contracts and offline verification are exported from the default entry. In-memory signing is available only from `@proof-carrying-workflows/suite-checkpoint-anchor/signing`; there is no CLI or filesystem integration.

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

The expected checkpoint and policy digests must arrive through independently retained external inputs. The returned result always states `policyCurrentness: "not-asserted"`. See [contract.md](contract.md) for rotation, archived-policy, capability, and non-claim boundaries.
