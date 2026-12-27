# External runtime adapters

This directory is the single package family for adapters that execute the generic external-runtime contract. It is an organizational boundary, not a registry or dynamic loader. Consumers import an adapter package explicitly and authorize its exact identity.

`docker-engine/` implements direct access to a local Docker Engine. Other engines can be added as sibling packages without changing profile packages or validation scenario layout.

For runs that require isolated services, see the [runner-private network profile](../external-profiles/runner-private-network/).
