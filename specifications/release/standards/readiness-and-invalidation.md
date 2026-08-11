# Readiness and Invalidation

## Binary, narrow readiness

`release-ready: true` is valid only for one exact compound candidate identity, release type, channel, destination scope, release-profile digest, artifact inventory, support/compatibility matrix, and evidence set with no open blocker or unchecked required scope.

A package-only, metadata-only, one-channel, one-platform, prerelease, or reproduction conclusion must say so. It never implies repository-wide, all-package, all-channel, all-environment, public, or production readiness.

The main validator alone writes the canonical readiness state after independent review. A qualified human or automated system may validate when its capability covers the declared evidence and semantic obligations. The writer, build, runner, and kernel do not close readiness.

The accepted readiness record is immutable. The validator remains non-writing for candidate, artifact, public metadata, listing, and preparation files during revalidation; it records readiness only after accepting the exact unchanged result. Any later candidate mutation invalidates that readiness and requires a new identity, snapshot, evidence set, and readiness record rather than an edit to history.

## Separate lifecycle states

Keep these fields independent:

- `release-ready`
- `publication-authorized`
- `published`
- `post-publication-verified`

Readiness never advances the other three. Publication authorization names exact operations, artifacts, versions, channels, destinations, credentials/capabilities, time boundary, and stop conditions. Publication evidence shows what happened. Post-publication verification compares retrieved state to exact candidate and artifact identities.

## Invalidation dependencies

Every claim records typed dependency selectors and non-path dependencies. Invalidate matched claims and readiness when any dependent item changes, including:

- source or candidate manifest;
- version declaration, manifest, lock, resolution, or dependency floor;
- toolchain or build configuration;
- generated output, artifact bytes, inventory, or package-content policy;
- support promise or compatibility matrix;
- documentation or localization checkpoint claim;
- migration/schema history or behavior;
- security, license, secret, or signing policy;
- edition, feature, listing, or distribution metadata;
- required scenario, manual observation, external state, or evidence; or
- release-profile scope, channel, destination, or digest.

Exact unaffected claims may carry only through a coherent complete transition. Mutable external state may require expiration or fresh observation even without a repository change.

## Two-transition currentness

The owning `S0` to `S1` trigger invalidates exact release dependencies under its supplied authority/provenance. Any release-owned correction uses separate `S1`-bound authority for `S1` to `S2`. Final readiness at `S2` proves upstream truth unchanged during correction.

When no correction is needed, revalidate at `S1` or use a coherent empty `S1` to `S1` transition. Missing or unverified trigger authority/provenance yields stale, indeterminate, or partial status.

## Kernel boundary

Kernel `accept` means only that the declared transition is eligible for independent release revalidation. It does not mean release-ready, authentic provenance, artifact-current, publication-authorized, published, signed, tagged, pushed, deployed, promoted, or post-publication-verified.
