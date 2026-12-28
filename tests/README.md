# Repository tests

Run `npm run test:all` from the repository root for all three groups and the individual workspace tests.

| Directory | Coverage | Command |
| --- | --- | --- |
| [repository/](repository/) | Architecture, Git hooks, local CI and release tooling | `npm run test:architecture` |
| [packages/](packages/) | Workspace inventory and offline installation of isolated packages | `npm run test:architecture` checks the inventory. `npm run test:packages` exercises the packages. |
| [scenarios/](scenarios/) | How PCW components work together | `npm test` includes these alongside repository and workspace tests. |

Unit tests stay with the package they exercise. Individual scenario guides describe optional live checks and their prerequisites.

## Cross-package scenarios

These private workspaces test how PCW components work together. They stay out of the distributed CLI. Dependencies flow from scenarios to product packages only.

Current scenarios:

- [`scenarios/audit-container/`](scenarios/audit-container/) exercises a generic disposable containerized audit-evidence vertical.
- [External runtime](scenarios/external-runtime/) checks the Git evidence bridge, Docker adapter integration and optional Docker pilot. The external-runtime package tests the supervisor.
- [`scenarios/suite-store-governance/`](scenarios/suite-store-governance/) exercises historical PCW self-governance mechanics and cross-target Base fanout without issuing domain claims. Its actual-repository smoke is explicit, read-only, clean-HEAD-only, and uses an external temporary store.
- [`scenarios/suite-anchor-custody/`](scenarios/suite-anchor-custody/) exercises external signing, provider-neutral publication chaining, exact local-Git compare-and-append/recovery, repository deletion, and offline verification. Its local bare repository supplies neither remote durability nor rollback resistance and the scenario is explicitly not pilot qualification.
- [`scenarios/remote-anchor-custody/`](scenarios/remote-anchor-custody/) composes injected macOS-Keychain and GitHub boundaries, publishes the complete public policy, deletes simulated key/provider state, and verifies the portable chain offline. It performs no real Keychain or GitHub operation and is explicitly not pilot qualification.
