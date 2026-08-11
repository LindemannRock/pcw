# Craft plugin profile family

The Craft plugin family contains two product packages:

- [`profile/`](profile/) owns strict adoption configuration, read-only target inspection, sanitized reports, domain-authority construction, and package-local contract tests.
- [`evidence/`](evidence/) consumes the profile and generic runtime contracts to materialize and bind authorized evidence proposals. Its default entry remains pure; executable inspection is an explicit separate capability.

Dependencies flow one way: the evidence bridge may depend on the profile and generic runtime packages; the profile does not depend on the evidence bridge, validation scenarios, or Craft workspace internals. Neither package imports from [`validation/`](../../../validation/).

Optional cross-package scenarios live under [`validation/scenarios/craft-plugin/`](../../../validation/scenarios/craft-plugin/) and consume these packages without copying their contracts or implementation.
