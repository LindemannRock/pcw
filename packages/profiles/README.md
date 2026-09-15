# Product profiles

This directory is the single canonical extension point for product profiles. Add a new profile once under `packages/profiles/<family>/`, with its implementation and required unit or contract tests owned by the package that ships them.

A profile family may contain more than one package when capabilities need distinct dependencies or safety boundaries. Optional system scenarios under [`validation/scenarios/`](../../validation/scenarios/) may consume these packages to prove cross-package behavior, but they never form a second registry or copy profile code.

Provider-mechanism adapters are not profiles. They live under `packages/runtime/release-version-adapters/`; a profile may bind a generic strategy-selection record without importing the selected concrete adapter.

Current families:

- [Craft plugin](craft-plugin/)
