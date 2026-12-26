# Custody adapters

This product tier contains explicit provider mappings for the generic [`suite-anchor-custody`](../suite-anchor-custody/) contract. Each provider is implemented once in its own private package, owns its provider-specific safety and recovery tests, and exposes side effects only from an explicit capability subpath. The generic custody package never imports this tier, and validation scenarios consume adapters one way rather than acting as another implementation registry.

Current adapters:

- [`git-repository/`](git-repository/) implements exact compare-and-append against a dedicated normal repository and local bare repository. It is a local preflight provider and does not claim off-device durability, branch protection, or rollback resistance.
- [`github-repository/`](github-repository/) implements exact compare-and-append against a caller-selected GitHub repository (private for version 1, public for compact version 2) through the Git data API. Publication and branch-protection inspection are separate explicit capabilities; neither claims rollback resistance.

Private-key providers are a separate explicit tier under [`../signer-adapters/`](../signer-adapters/). The pilot macOS Keychain adapter uses a native Security.framework/CryptoKit helper and truthfully models an exportable generic-password key; it does not claim non-exportable custody.
