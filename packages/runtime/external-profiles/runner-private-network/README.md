# Runner-private Network Profile

This private package owns the first additive multi-container profile for database-backed checks such as `composer ci:full`.

The default and `./contracts` entries are portable contract code. `./signing` accepts an in-memory Ed25519 key. `./verification` verifies a retained plan, authority, policy, v1 evidence artifact, signed observation, and cleanup proof offline. Concrete Docker lifecycle code remains in the Docker adapter tier.

See [contract.md](contract.md) for the exact boundary and limitations.
