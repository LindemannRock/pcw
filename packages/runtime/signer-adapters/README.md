# Signer adapters

`packages/runtime/signer-adapters/<provider>/` is the product tier for concrete private-key custody and signing providers. A caller selects one adapter explicitly; there is no dynamic registry or discovery protocol.

Default and contract entries remain pure. Key creation, import, signing, deletion, filesystem inspection, native helpers, processes, credentials, and platform APIs are exposed only through separately named capability entries. Generic signature subjects and trust-policy verification remain owned by the inward signing contracts, not by an adapter.

The first adapter is the pilot-only [macOS Keychain adapter](macos-keychain/). Its exportable generic-password model is intentionally weaker than non-exportable Secure Enclave, HSM, or KMS custody.
