# Software Audit Workflow

This package is a tool-independent workflow for evidence-based software audits. It can be used with a human reviewer, Codex, Claude, or another coding agent. It supports standalone repositories, monorepos, nested repositories, and shared packages.

The workflow enforces one non-negotiable lifecycle:

1. Discovery is read-only for product and test source.
2. The main audit admits only evidence-backed findings.
3. The owner reviews and explicitly approves exact findings and fix batches.
4. A separate, user-visible fix session implements only the approved scope.
5. The main audit independently revalidates the returned change.
6. The owner controls the commit checkpoint and release decision.

Start with [workflow.md](workflow.md). Teams adopting the package should then complete [adopting-the-workflow.md](adopting-the-workflow.md) and keep the definitions in [terminology.md](terminology.md) unchanged.

## Package map

| Path | Purpose |
|---|---|
| [workflow.md](workflow.md) | End-to-end lifecycle and closure contract |
| [contract.json](contract.json) | Machine-readable operations, modes, record templates, and disposition vocabulary |
| [adopting-the-workflow.md](adopting-the-workflow.md) | Repository, command, environment, and handoff mapping |
| [terminology.md](terminology.md) | Stable role and state definitions |
| [prompts/](prompts/README.md) | Copyable prompts for each session boundary |
| [templates/](templates/pre-release-audit.md) | Lifecycle records, inventories, evidence, and handoffs |
| [standards/](standards/finding-admission.md) | Admission, scope, safety, repository, and release standards |
| [examples/minimal-sanitized-example.md](examples/minimal-sanitized-example.md) | Small fictional end-to-end example |

The package includes executable mapping tests for the shared kernel. They prove that a separately owner-approved, baseline-bound fix result can be checked for exact change authority, result-bound evidence, and claim invalidation before main-audit revalidation. Kernel acceptance is not an audit disposition, closure decision, release approval, owner authentication, or execution-provenance claim.

## Core guarantees

- No agent or reviewer approves its own work.
- An audit session cannot implement fixes.
- A fix session cannot assign findings, change dispositions, mark findings done, close areas, or approve its own output.
- A candidate is not a finding until the main audit proves its supported trigger, responsibility, reachability, impact, exposure, safeguards, and proportionate correction boundary.
- Unsupported corruption, invalid trusted inputs, speculative history, style preferences, and test-manufactured states do not become findings.
- Scope expansion requires a recorded stop and renewed owner approval.
- Tests own and clean every resource they create. Blanket cleanup cannot conceal leaks.
- Development test infrastructure stays out of customer and release packages.
- Documentation, translation/localization, CI, database, and release work remain explicit handoffs rather than silent audit expansion.

## Distribution readiness

The package is structurally ready to copy as a directory or publish as documentation after an owner chooses:

- a software/content license;
- a versioning and changelog policy;
- a distribution location and package name;
- whether downstream adaptations may change the core role boundaries;
- whether to create tool-specific integrations, such as a Codex skill or editor plugin.

No license is included. Absence of a license is an unresolved distribution decision, not permission to assume one. This package is intentionally not a `SKILL.md`, agent plugin, or tool-specific extension.
