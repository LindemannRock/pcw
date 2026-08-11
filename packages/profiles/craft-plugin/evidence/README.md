# Craft plugin evidence bridge

This additive outer profile package turns explicitly selected Craft check recipes into a strict process-local evidence plan and a separately anchorable execution-authority proposal. It does not change the version-1 evidence, linked-proof, authenticated-provenance, kernel, or orchestrator records.

The public flow is deliberately split:

1. `inspectCraftEvidenceResolution`, from the explicit `./inspection` capability entry, resolves only explicit absolute executable paths and hashes canonical regular executables without `PATH` lookup, a shell, or command execution. The default contract entry has no filesystem capability.
2. `materializeCraftEvidenceProposal` deterministically creates a sanitized proposal plus the raw process-local plan. A proposal is not authorization.
3. `bindCraftEvidenceAuthority` requires the separately retained raw plan, accepts independently supplied expected execution-authority, linked-authority, and trust-policy digests, recomputes the exact normalized plan digest, verifies the separately supplied trust policy, and only then returns an execution binding and unchanged orchestrator run-authority envelope.

The bridge retains and cross-validates the complete Craft profile, adoption configuration, adoption report, domain-authority payload, canonical kernel authorization, claims, plan summary, and orchestration bindings. Required Craft recipes, kernel required evidence, plan checks, and later evidence records must be the same exact ID set and order.

Package-local tests own resolution validation, exact argv/environment/limit binding, credential-shaped environment rejection, raw-plan integrity, independently retained anchors, and execution-authority binding. The validation package retains the disposable multi-package repository/evidence/orchestrator vertical and its independent-validator handoff tests.

Candidate-file recipes bind only the selected top-level executable file. They do not bind a shebang interpreter, imports, subprocesses, or transitive runtime closure. A DDEV recipe binds only the exact host launcher bytes and argv. Its `{target}` or `{workspace}` `--dir` value must be an explicit absolute in-container POSIX path; host paths are never translated or guessed. This version does not prove the DDEV daemon, image, container, mounted filesystem, Composer dependencies, Act runtime, or any other execution closure.

Explicit environment values remain process-local and are bound by the raw-plan digest, but credential-shaped names are rejected before proposal materialization. Matching is case-insensitive after uppercasing and rejects underscore-delimited or complete names in these families: `API_KEY`, `APIKEY`, `TOKEN`, `PASSWORD`, `PASSWD`, `SECRET`, `CREDENTIAL`, `CREDENTIALS`, `PRIVATE_KEY`, `PRIVATEKEY`, `ACCESS_KEY`, `ACCESSKEY`, `AUTHORIZATION`, and `COOKIE`. This is a conservative name policy, not value-content secret detection and not proof that an allowed value is harmless. Checks that need credentials are outside the version-1 bridge.

This package does not grant audit closure, approval, identity, Base-plugin authority, release readiness, or domain completion. Its local hashes and the orchestrator history are not immutable against full replacement without externally retained anchors. The runner has no hostile-check sandbox or filesystem lock. The validation package exercises only a disposable synthetic candidate-file check; DDEV and Act execution remain forbidden and unvalidated.
