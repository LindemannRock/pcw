# External runtime adapters

This directory is the single package family for adapters that execute the generic external-runtime contract. It is an organizational boundary, not a registry or dynamic loader. Consumers import an adapter package explicitly and authorize its exact identity.

`docker-engine/` implements direct access to a local Docker Engine. Other engines can be added as sibling packages without changing profile packages or validation scenario layout.

The first real package profile is direct, single-container, network-none `composer ci`. DDEV remains a human development convenience and is not an evidence runtime. `composer ci:full` uses the separate [runner-private network profile](../external-profiles/runner-private-network/). Act can run local CI checks. The adapter for using those runs as PCW evidence is deferred indefinitely. Existing DDEV and Act Craft recipes remain inert compatibility metadata; see the [runtime pilot gates](../../../docs/runtime-pilot-gates.md).
