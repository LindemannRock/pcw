# External runtime adapters

This directory is the single package family for adapters that execute the generic external-runtime contract. It is an organizational boundary, not a registry or dynamic loader. Consumers import an adapter package explicitly and authorize its exact identity.

`docker-engine/` implements direct access to a local Docker Engine. Other engines can be added as sibling packages without changing profile packages or validation scenario layout.

DDEV and Act are not aliases of the Docker adapter. Each owns a broader orchestration boundary and requires a separate adapter-qualified contract before execution. Their current Craft recipes remain inert; see the [runtime pilot gates](../../../product/runtime-pilot-gates.md).
