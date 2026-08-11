# Gates and Compatibility

## Gate profile

The adoption profile maps each release type and channel to required, optional, not-applicable, or forbidden gates. Required gates cannot be downgraded during writer execution.

At minimum decide explicitly whether each of these applies:

- repository-state cleanliness or declared preserved changes;
- build determinism, generated assets, artifact bytes, and package contents;
- version, changelog, release-note, dependency, support, migration, docs/localization, edition/feature, listing, and distribution consistency;
- quality, behavioral test, security, vulnerability, license, secret, and policy checks;
- fresh install and first-run behavior;
- supported upgrade and migration paths;
- rollback, restore, and downgrade policy and scenarios;
- uninstall and data-retention behavior;
- representative runtime and manual interactions;
- compatibility environments and architectures;
- publication-destination requirements without performing publication; and
- owned cleanup on every outcome.

N/A and deferred each require a concrete reason, accountable owner, scope, revisit trigger, and declared blocking effect. A required failed gate cannot be relabeled N/A.

## Exact compatibility rows

Each row names exact runtime, operating environment, host platform/framework, data or storage service, architecture, install channel, dependency inputs, candidate/artifact digest, initial state, actions, expected result, actual result, evidence, and cleanup.

Success on the newest environment proves only that row. It cannot establish the declared minimum, upgrade from a prior supported version, rollback, restore, downgrade, uninstall, another architecture, another data service, another install channel, or every supported variant.

## Lifecycle scenarios

Fresh install, upgrade, migration, rollback, restore, downgrade, uninstall, and data retention are separate scenarios. If a capability is unsupported, record the public policy and user-safe behavior instead of inventing a success case.

Migration/data-safety evidence identifies starting schema/data, operations, failure/interruption behavior, resulting state, backup/restore expectations, and residue. Automated success does not by itself prove an appropriate data-loss or rollback policy.

## Dynamic and manual boundaries

External services, propagation, platform behavior, browser or device interactions, and manual workflows are proved only for exact declared inputs and observation windows. Independent review may be a qualified human or automated system whose capabilities include the relevant interaction and semantic judgment.

Automated evidence alone cannot establish product correctness, support-policy appropriateness, release-note completeness, migration/data safety, audience clarity, or manual interaction outcomes beyond its declared capability.
