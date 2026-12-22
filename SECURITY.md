# Security Policy

## Reporting a vulnerability

Please report suspected vulnerabilities in Proof-Carrying Workflows (PCW) privately. **Do not open a public issue or pull request with reproduction details.**

Email [security@lindemannrock.com](mailto:security@lindemannrock.com) with the subject “PCW security report”. If GitHub private reporting is available, you can also [submit a private report](https://github.com/LindemannRock/proof-carrying-workflows/security/advisories/new).

Include what you can:

- The affected PCW version or commit, operating system, Node.js version and installation method.
- What you expected PCW to allow or reject, what happened instead and the potential impact.
- Minimal reproduction steps using a disposable project and synthetic data.

Remove credentials, signing material, private repository paths, customer data and signed download URLs. Please don't attach a full run store, repository or unredacted CI log. If the report requires sensitive material, ask how to share it first.

## Scope

Examples of issues to report privately include:

- PCW accepting altered evidence, a mismatched installation or an unauthorized transition as valid.
- Unexpected reads or writes outside the configured project or store.
- Private data appearing in an exported report, log or release archive.
- A compromised release asset or a flaw in PCW's handling of a dependency.

PCW checks submitted records against declared rules. It does not sandbox arbitrary commands or authenticate a person from an actor ID. If you believe PCW violates a documented guarantee, include the relevant command and the guarantee in your report.

## Affected versions

PCW is in early development. Please identify the exact affected release, including older versions. If you have already checked a newer release, include the result. You do not need to upgrade before reporting.

## Coordinated disclosure

Please give us time to investigate and coordinate a fix before publishing details. Let us know whether you would like credit or prefer to remain anonymous.

For ordinary bugs and usage questions, use [GitHub Issues](https://github.com/LindemannRock/proof-carrying-workflows/issues) or [support@lindemannrock.com](mailto:support@lindemannrock.com).
