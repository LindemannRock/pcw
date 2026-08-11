# Suite Anchor Custody

This private Node.js 22+ package defines the provider-neutral, append-only publication record and predecessor chain for authenticated suite checkpoints. The default, `./contracts`, and `./verification` entries are pure and work offline. External signing and provider publication are available only through `./publication` and require caller-supplied expected checkpoint, policy, predecessor, publication, and provider-head inputs.

The canonical record embeds the complete checkpoint and unchanged signed anchor, recomputes their digests and portable store identity, and binds the exact policy reference, sequence, and previous publication digest. Provider paths, URLs, commits, timestamps, receipts, and durability claims never enter its identity.

An expected-head chain verification can reject a valid older prefix only when the caller supplies the exact expected publication digest through an independently retained channel. Historical-consistency verification is separately named and cannot claim rollback resistance. No result grants domain currentness, certification, approval, current-policy selection, remote durability, or rollback resistance.

The macOS Keychain is not implemented here. Its `security` CLI does not provide the required raw Ed25519 signing interface for a non-exportable Keychain key. A later adapter needs an explicitly selected, testable native signing boundary; emulating that behavior with an injected command would be misleading.
