# Custody adapters

This product tier contains explicit provider mappings for the generic [`suite-anchor-custody`](../suite-anchor-custody/) contract. Each provider is implemented once in its own private package, owns its provider-specific safety and recovery tests, and exposes side effects only from an explicit capability subpath. The generic custody package never imports this tier, and validation scenarios consume adapters one way rather than acting as another implementation registry.

Current adapter:

- [`git-repository/`](git-repository/) implements exact compare-and-append against a dedicated normal repository and local bare repository. It is a local preflight provider and does not claim off-device durability, branch protection, or rollback resistance.

The macOS Keychain is not represented by a package. The `security` CLI does not expose the required raw Ed25519 operation over a non-exportable Keychain key. A later adapter requires an explicitly selected native signing boundary; an injected command that merely imitates those semantics would not be a truthful production adapter.
