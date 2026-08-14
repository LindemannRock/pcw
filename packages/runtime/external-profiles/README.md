# External Runtime Profiles

This tier contains additive, versioned execution profiles that cannot be represented by the strict single-container, network-none external-runtime v2 contract. Profiles depend inward on generic runtime contracts. They do not relax or reinterpret an earlier contract.

`runner-private-network` is the first profile. It authorizes exactly one application container, one database container, and one runner-owned internal network with no published ports and no external egress.
