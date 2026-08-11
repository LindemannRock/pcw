# Adopting the Workflow

Adoption means mapping this package to a team's real repositories and release contract without weakening its role boundaries. Complete the table below before the first audit.

## 1. Map the placeholders

| Placeholder | Team value | Notes |
|---|---|---|
| `WORKSPACE_ROOT` | | Top of the working workspace or monorepo |
| `PACKAGE_ROOT` | | Root of the package being audited |
| `PACKAGE_HANDLE` | | Stable package identifier |
| `AUDIT_RECORD_PATH` | | Canonical pre- or post-release lifecycle record |
| `SOURCE_INVENTORY_PATH` | | Inventory created from [source-inventory.tsv](templates/source-inventory.tsv) |
| `BASELINE_SHA` | | Clean source checkpoint before discovery or fixing |
| `QUALITY_GATE_COMMAND` | | Complete package-owned automated gate |
| `FOCUSED_TEST_COMMAND` | | Risk-specific focused tests |
| `FULL_TEST_COMMAND` | | Meaningful full test suite |
| `BUILD_COMMAND` | | Authored-source build, when applicable |
| `CI_PARITY_COMMAND` | | Local or hosted CI-equivalent check, when applicable |
| `DOCS_WORKFLOW` | | Team's documentation update and validation contract |
| `TRANSLATION_WORKFLOW` | | Team's localization update and validation contract |
| `RELEASE_WORKFLOW` | | Team's release-readiness and publication contract |

Commands may be shell, task-runner, IDE, or hosted-service actions. For example, `npm test`, `cargo test`, `dotnet test`, or a CI workflow dispatch can fill a placeholder; none is universally required.

## 2. Map repository ownership

Record every repository that can participate:

| Repository | Root | Nested or standalone | Owner | Writable in audit? | Commit checkpoint |
|---|---|---|---|---|---|
| Product package | `PACKAGE_ROOT` | | | No | Required after accepted fixes |
| Workspace/monorepo | `WORKSPACE_ROOT` | | | Audit records only if declared | Separate if changed |
| Shared package(s) | | | | No unless separately approved | Separate per repository |
| Documentation/localization | | | | Only through handoff | Team policy |

For nested repositories, run status, diff, and commit checks inside the repository that owns each path. Never let a parent repository absorb excluded nested source. For monorepos, define package-owned paths and unrelated sibling paths before discovery. For shared packages, treat representative consumers and independent approval as part of the correction boundary.

## 3. Map supported product variants

List the variants the package claims to support:

- operating systems and runtime versions;
- databases and storage engines;
- local and hosted backends;
- editions, feature flags, sites, regions, or locales;
- synchronous, queue, scheduled, and long-running-process paths;
- public APIs, user interfaces, command-line tools, and integrations;
- source-to-generated or source-to-distribution boundaries.

Convert repeated variants into capability matrices before scanning. A claim that cannot be exercised needs an explicit manual, structural, or separate-environment verification plan.

## 4. Map test and data safety

Document:

- which databases, caches, queues, file roots, services, containers, and browser profiles tests may use;
- how a test proves ownership of each created resource;
- how cleanup runs after success, failure, timeout, and interruption;
- which environments contain owner/customer data and are read-only;
- where disposable environments are created and destroyed;
- how customer/release archives exclude test fixtures, CI helpers, local credentials, and development infrastructure.

Use [test-data-safety.md](standards/test-data-safety.md) as the minimum contract. If the existing suite cannot run without deleting or overwriting unowned state, stop the audit run. Treat safe test infrastructure as a separately scoped prerequisite, not an ordinary product-fix detail.

## 5. Map handoffs

For each possible code change, identify the owning workflow and completion evidence:

| Change | Handoff | Completion evidence |
|---|---|---|
| User-visible behavior or configuration | `DOCS_WORKFLOW` | Docs record/gates updated |
| User-facing key, value, or call site | `TRANSLATION_WORKFLOW` | Locale parity/lint/status updated |
| Schema, migration, or existing data | Database/migration policy | Inventory, backup, cleanup, rollback, approval |
| CI or aggregate verification | CI/tooling policy | Constituents, failure propagation, cleanup, package boundary |
| Release packaging | `RELEASE_WORKFLOW` | Customer archive excludes development tooling |

These handoffs may be required by an approved fix, but the audit session itself does not perform them.

## 6. Choose initial defaults

Adopt team defaults for:

- Quick, Standard, and Full mode budgets from [scope-and-time-control.md](standards/scope-and-time-control.md);
- severity vocabulary;
- release-blocker policy from [release-blocker-classification.md](standards/release-blocker-classification.md);
- audit record location and retention;
- commit ownership and signature requirements;
- evidence retention for security, privacy, and regulated data.

Do not change the following: audit-before-fix, explicit owner approval, separate fix session, independent revalidation, exact commit checkpoint, no self-approval, and stop-on-expansion.

## Adoption readiness checklist

- [ ] All placeholders have real values.
- [ ] Repository and nested-repository ownership is explicit.
- [ ] Supported variants and required matrices are listed.
- [ ] Quality gates and separate environment gates are mapped.
- [ ] Test resource ownership and cleanup are proven.
- [ ] Documentation, localization, database, CI, and release handoffs are mapped.
- [ ] Customer/release package exclusions are verified.
- [ ] Owner and main-audit revalidator are named or assignable.
- [ ] Licensing and distribution terms for this workflow package are decided.
