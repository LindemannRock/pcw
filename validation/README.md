# Validation scenarios

This directory contains private, optional system scenarios that prove meaningful behavior across product-package boundaries. It is not a profile registry, shipped runtime, or required mirror of `packages/`.

New profiles are added once under [`packages/profiles/`](../packages/profiles/), and their required unit or contract tests stay with each package. Add a scenario here only when a cross-package integration boundary needs proof. Scenarios import product code one-way and never copy profile contracts or implementation.

Current scenarios:

- [`scenarios/craft-plugin/orchestration/`](scenarios/craft-plugin/orchestration/) exercises the assessment-only Craft profile and orchestrator composition.
- [`scenarios/craft-plugin/evidence/`](scenarios/craft-plugin/evidence/) exercises the synthetic local-process Craft evidence vertical.
- [`scenarios/audit-container/`](scenarios/audit-container/) exercises a generic disposable containerized audit-evidence vertical.
- [`scenarios/external-runtime/`](scenarios/external-runtime/) exercises the generic runtime-v2 authority, fake-engine supervisor, signed observation, cleanup recovery, pure offline verifier, and a separately gated direct-Docker synthetic pilot. It remains one scenario package, not an adapter registry.
