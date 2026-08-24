# Adopting the Release Workflow

Complete the [adoption profile](templates/adoption-profile.md) before a run and bind adopter routing to [contract.json](contract.json). Adoption maps this workflow to a real product without making repository, provider, package, channel, environment, dependency, or tool assumptions.

## 1. Declare repositories and ownership

Map product source, release-owned metadata, manifests and locks, generated inputs, documentation, localization, migrations, public support promises, distribution metadata, listing content, workflow records, and lifecycle records. For nested or separate repositories, name each write and publication authority. A parent repository does not absorb independently owned content.

## 2. Declare release types and channels

Define report-only readiness audit, patch/minor/major package release, prerelease or release candidate, first-public distribution, metadata-only update, and post-publication verification or reproduction as applicable. Add adopter-defined types without weakening candidate identity, evidence, separation, or readiness invariants.

Channels and destinations are arbitrary adopter data. Define candidate, testing, restricted, public, long-term, or other channels without assuming a particular service.

## 3. Declare version and truth policy

Record version syntax, compatibility meaning, prerelease rules, source-of-truth ordering, changelog and release-note ownership, manifest/lock relationships, migration/schema policy, edition or feature metadata, support promises, and conflict resolver. Existing public pages, listings, and earlier releases remain witnesses.

## 4. Declare dependencies and supported environments

Map direct declared floors, resolved versions, transitive effective floors, optional and peer dependencies, platform/environment floors, channel constraints, security policy, and reproducible resolution requirements. Declare the compatibility matrix across runtime, operating environment, data/storage service, host platform or framework, architecture, and install channel.

Keep constraints/public claims, canonical quality-runtime gates, exact-candidate runtime rows, the supported host-platform/framework floor, database/backend portability, and manual/live evidence as separate layers. Map canonical/package runner byte-and-digest currentness and package-owned meaningful smoke without embedding the adopter's runner implementation in this generic package. Declare proportional row invalidators and the exact unchanged-input proof required for evidence reuse.

## 5. Declare builds, artifacts, and package contents

Define toolchain/build profile identity, deterministic-build expectations and allowed explanations, generated-output ownership, source-to-artifact derivation evidence, required artifact formats, byte-digest algorithm, allow/deny content rules, secret and private-file exclusions, and retention. A signing or attestation policy may be recorded; this package does not perform either action.

## 6. Map gates and dependent claims

For every release type and channel, declare required quality, test, dependency, security, license, secret, install, upgrade, migration, rollback, restore, downgrade, uninstall, data-retention, runtime, manual, documentation, localization, listing, and cleanup evidence. State which checks can be automated and which semantic or interaction judgments need independent qualified review.

## 7. Map authority and transitions

Identify who or what may freeze pre-write authority. It may be an owner/system or the same main validator that later revalidates, acting before delegation in a distinct capacity. The writer is separate and cannot expand the record.

For product-triggered preparation map:

- the owning workflow that supplies an authorized, provenance-backed `S0` to `S1` trigger; and
- a separate release-only authority anchored to `S1` for an optional `S1` to `S2` correction.

If no release-owned correction is needed, revalidate at `S1` or record a coherent empty `S1` to `S1` transition.

Map the established PCW coordinator as the one visible release lead, with provider-independent operation states, authority-envelope retention, one writable lease per target worktree, distinct writer/validator roles, exactly one next action, and durable recovery sources. Limit it to routing and coordination state; it cannot write, validate, independently accept results, decide readiness, authorize publication, publish, or manufacture proof. An already dispatched or running operation must be resumed or awaited, not duplicated.

Map the authoritative release, audit, documentation, and localization lifecycle records, including ignored records. Define their proportional pre-commit reconciliation rules, the repository adapter used for exact candidate identity, the owner continuation event, and the coordinator's automatic routing of final-commit discovery/equivalence and post-commit record binding to `main-release-validator`. The validator may record its verified result; the coordinator may only route and retain the returned handoff. Repository cleanliness is never a substitute for reading those records.

## 8. Keep outer capabilities separate

Release preparation does not authorize product fixes, policy changes, documentation or localization corrections, signing, tagging, pushing, publication, catalog submission, deployment, promotion, or communication. Map each separately.

## Adoption readiness checklist

- [ ] Repository/provider and ownership boundaries are explicit.
- [ ] Release types, candidates, channels, destinations, and version policy are declared.
- [ ] Truth ordering and conflict/HOLD handling are frozen.
- [ ] Direct, resolved, transitive, optional/peer, platform, and channel dependency constraints are distinct.
- [ ] Toolchain, build, artifact, package-content, digest, and derivation rules are explicit.
- [ ] Support/compatibility environments and lifecycle scenarios are finite and exact.
- [ ] Compatibility layers, canonical-runner currentness, meaningful smoke, per-row invalidation, and evidence reuse are explicit.
- [ ] Documentation, localization, security, policy, and product claims have owning workflows.
- [ ] Typed release-writer selectors deny product/runtime, documentation, localization, policy, authority, and lifecycle paths.
- [ ] Trigger and release-correction transitions have distinct authority records.
- [ ] Readiness, publication authorization, publication, and post-publication verification are separate.
- [ ] The established coordinator is the one visible lead; its routing-only boundary, one writable lease, independent validator, durable recovery, and exactly one next action are mapped.
- [ ] Ignored-record reconciliation, pre-commit candidate identity, automatic post-commit binding, and no-change behavior are mapped.
- [ ] Cleanup, privacy, no-network core evaluation, and broken-runner policy are explicit.
- [ ] Package license and standalone publication decisions remain owner-controlled.
