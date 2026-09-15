# Craft Plugin Profile

This private prototype maps Proof-Carrying Workflows to a Craft plugin repository without adding Craft policy to the generic orchestrator profile. It provides a canonical four-workflow profile, a strict adopter-owned configuration contract, a read-only target inspector, and a deterministic domain-authority payload builder.

Candidate release-version strategy and `@since` policy use the separate additive [release-version adoption package](../release-version/) so this package does not acquire a release-mechanism dependency or language-scanning responsibility. A release-version run must supply that explicit companion adoption record; repository discovery cannot fill it in.

The profile declares exactly `audit`, `documentation`, `localization`, and `release`. It does not define executable lifecycle code, issue authority, authenticate an approver, execute checks, change workflow status, or replace an adopter's policy sources. Adopters map their own records, path families, locale policy, shared packages, and quality requirements in a versioned configuration such as [the sanitized example](examples/adoption.json).

## Repository boundaries

The inspector accepts an explicit canonical workspace root and a repository-relative plugin target. The target must be a real directory, contain no symlink indirection, remain inside the workspace, and be its own Git toplevel. Its only process capability is a fixed set of bounded, read-only Git acquisition operations run without a shell and with a controlled Git environment. It never runs a quality recipe or workflow command. Reports retain portable plugin identity, snapshot IDs, record-relative paths, sizes, and digests; they do not retain host paths or raw internal record contents.

Many adopters keep local lifecycle records in ignored paths such as `.internal/audit/pre-release.md`. Those files are outside the Git candidate snapshot. Their separate digest inventory can bind a domain authority decision to the observed local records, but it does not make their contents Git-verifiable. A tracker or policy file owned by a parent workspace likewise cannot be folded into an independent plugin repository's single Git transition. Coordinated changes need another authorized target or explicit external coordination evidence.

Record adoption has three explicit families. Canonical mappings name the owning audit, documentation, localization, release, and planning records. Conditional typed selectors inventory zero or more workflow evidence or listing records. External-coordination mappings never pretend to be plugin Git content: authority construction requires a selected-workflow decision of `resolved` with an evidence digest, `not-applicable`, or `unresolved`. Unresolved coordination is permitted only for an assessment-only authority.

A shared or Base package is also a separate target and authority boundary. The profile can report whether a plugin declares that dependency and can require read-only seam checks. It can never authorize edits to the shared package from a plugin run.

## Workflow handoffs

- Audit policy records pre-release and post-release phases and the main-audit → separate fix session → independent revalidation boundary. A fix result cannot grant closure.
- Documentation policy distinguishes review, authorized update, creation, and change-triggered work. Adopter policy remains the authority for page structure, writing quality, metadata, illustration, and synchronization.
- Localization policy keeps structural evidence distinct from semantic review and makes the locale set configurable. The twelve locales in the example are an adopter choice, not universal Craft behavior.
- Release policy keeps readiness, publication authority, publication, and post-publication verification separate.

The orchestrator's technical `validated` state means only that a distinct declared validator submitted a valid decision and report. Canonical audit closure, documentation currentness, localization finality, release readiness, and publication remain decisions of their owning workflow records.

## Inert quality recipes

Check recipes are data, not commands to execute. They use tokenized argument vectors and never contain a shell string. DDEV recipes demonstrate raw execution with an explicit `--dir` placeholder, but this package neither locates DDEV nor turns a recipe into evidence-runner authority. A later coordinator must select, resolve, bound, and authorize an evidence plan explicitly. Authority construction requires an explicit assessment/package-completion/checkpoint intent and an explicit meaningful-tests decision. The adopter's `requiredWhen` policy derives minimum recipe IDs; a package-completion authority cannot omit its configured `composer ci` or aggregate quality gate.

`composer fix-cs` and documentation synchronization are mutating actions and cannot be passing evidence checks. Composer scripts are candidate-owned orchestration even when invoked through an externally resolved DDEV executable. Selected Composer recipes therefore bind the exact Composer definition and recursively referenced Composer `@alias` definitions plus adopter-declared candidate input files such as static-analysis configuration or a quality-gate script. This is deliberately called an alias closure, not a complete inference of every file a command may read. Candidate-owned Act wrappers are bound the same way. Adopters must declare all candidate inputs their recipe depends on.

`verifyResultCandidateCommitments()` re-inspects the result candidate before an evidence recipe is materialized or run. A changed Composer definition, referenced candidate input, or Act script rejects and requires renewed authority. Initial-snapshot binding alone is insufficient because an otherwise authorized source transition could weaken the check used to evaluate its own result.

## Domain-authority binding

`buildDomainAuthorityPayload()` binds the canonical profile and adopter configuration digests, the complete validated adoption-report digest, selected workflow/phase/mode and completion decisions, portable plugin identity, initial plugin Git snapshot, canonical and conditional ignored-record inventory facts, external-coordination decisions, and named evidence-eligible recipe commitments. Audit phase must match inspected pre-release/published classification. A detected legacy audit record permits only the explicit legacy-migration mode until migration is no longer required.

`computeDomainAuthorityDigest()` produces the opaque digest suitable for the orchestrator's external `domainAuthorityDigest` field. `validateDomainAuthorityPayload()` checks the portable payload's intrinsic structure and cross-field consistency. Adopter-specific recipe minima and report-to-config relationships require the retained adoption config and report and are enforced by the builder and result-time verifier; the digest-only payload validator cannot reconstruct omitted external records. None of these functions issue or authenticate authority.
