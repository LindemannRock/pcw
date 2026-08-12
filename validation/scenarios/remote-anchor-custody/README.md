# Remote anchor custody validation

This private validation consumer composes the generic custody chain with the explicit GitHub-repository and macOS-Keychain adapters. It uses injected, in-memory provider boundaries only: no GitHub request and no Keychain mutation occurs.

The scenario imports an ephemeral Ed25519 key into a fake Keychain boundary, signs and publishes one complete suite checkpoint plus its full public trust policy through a fake GitHub Git-data boundary, deletes the fake key and provider state, and then verifies the retained portable records offline.

It proves package composition, full-policy availability, exact-head binding, signature verification after key deletion, and one-way validation dependencies. It does not qualify the adapters for production, prove native Keychain secrecy, make an exportable key non-exportable, prove GitHub durability, observe protected branch state, or provide rollback resistance. Real publication remains separately gated.
