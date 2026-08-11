# Suite Anchor Custody Validation

This private one-way scenario composes the external signer callback, provider-neutral custody publication chain, and local Git repository adapter. It uses an injected ephemeral key fixture plus disposable normal and local bare repositories. It does not open a suite store or target, use a real provider, access a network, or retain credentials.

The scenario deletes both disposable repositories before pure offline verification. Its result is deliberately labelled `providerScope: "local-bare-repository"`, `remoteDurability: "not-asserted"`, `rollbackResistance: "not-asserted"`, `policyCurrentness: "not-asserted"`, `domainCurrentness: "not-asserted"`, `pilotQualification: false`, and `certification: "not-issued"`. It is a local mechanics preflight, not pilot evidence or a product adapter registry.
