# Proof-Carrying Workflows

This directory develops a standalone-oriented system for evidence-backed repository work. It is hosted here during early development, but its contracts and kernel are intentionally independent of this repository's domain, layout, private conventions, and agent or tool vendor.

PCW is an accountability and certification layer, not a containment layer. It can reject a submitted result, invalidate claims, or refuse certification when changes exceed supplied authority or proof is insufficient. It does not intercept general filesystem or tool operations and therefore cannot guarantee that an unauthorized change was never made. An adopter-owned harness may use the same policy selectors to prevent operations, but that mediation remains outside PCW and does not become PCW evidence unless it is independently acquired and verified under an authorized evidence contract.

## Repository layout

- [`packages/core/`](packages/core/) contains the dependency-free [kernel](packages/core/kernel/), the innermost portable contract and evaluator.
- [`packages/runtime/`](packages/runtime/) contains the executable Git adapter, composition, evidence, linked-proof, authenticated-provenance, generic [external runtime](packages/runtime/external-runtime/), explicit [external-engine adapters](packages/runtime/external-adapters/), product-facing orchestrator, generic [suite store](packages/runtime/suite-store/), authenticated [suite checkpoint anchor](packages/runtime/suite-checkpoint-anchor/), provider-neutral [suite-anchor custody](packages/runtime/suite-anchor-custody/), explicit [custody adapters](packages/runtime/custody-adapters/), and explicit [signer adapters](packages/runtime/signer-adapters/). These packages keep the existing inward dependency direction.
- [`packages/profiles/`](packages/profiles/) is the single canonical extension point for product profiles. The [Craft plugin family](packages/profiles/craft-plugin/) keeps its strict, read-only [profile](packages/profiles/craft-plugin/profile/), additive [evidence bridge](packages/profiles/craft-plugin/evidence/), and [suite-store adapter](packages/profiles/craft-plugin/suite-store/) as separate packages with package-local tests.
- [`specifications/`](specifications/) contains the tool-independent [audit](specifications/audit/), [documentation](specifications/documentation/), [localization](specifications/localization/), and [release](specifications/release/) workflow contracts.
- [`integrations/`](integrations/) contains optional transport adapters. The [agent and CI package](integrations/agent-ci/) provides one portable Agent Skill and one offline verification template without granting authority.
- [`validation/`](validation/) contains private, optional cross-package [scenarios](validation/scenarios/) that consume product packages one-way. It is not a second profile or adapter registry, an implementation tier, or a shipped runtime, and no product package may depend on it. Current scenarios include the assessment-only [Craft orchestration smoke](validation/scenarios/craft-plugin/orchestration/), [synthetic Craft evidence vertical](validation/scenarios/craft-plugin/evidence/), generic [audit container](validation/scenarios/audit-container/), [external-runtime validation](validation/scenarios/external-runtime/) with injected-engine coverage plus a separately gated direct-Docker pilot, [suite-store governance validation](validation/scenarios/suite-store-governance/) for historical PCW self-mechanics plus disposable cross-target Base fanout, the local-only [suite-anchor custody preflight](validation/scenarios/suite-anchor-custody/), and injected [remote-anchor custody composition](validation/scenarios/remote-anchor-custody/).
- [`product/`](product/) contains the standalone [requirements](product/requirements.md), [architecture](product/architecture.md), and [prior-art interoperability decision](product/interoperability.md); [`scripts/`](scripts/) contains repository-development validation such as package isolation.

The organization separates product code, adopter profiles, workflow policy, optional integrations, and validation without changing npm package names, public exports, commands, artifact formats, or contract meaning.

## Workflow catalog

[`specifications/catalog.json`](specifications/catalog.json) gives each generic workflow a stable ID, version, entrypoint, adoption guide, and content digest. It is an installation-independent discovery record: every path is relative to the PCW distribution root, so a checkout can move without changing catalog coordinates.

`pcw-workflow-bundle-path-length-bytes-v1` computes SHA-256 over the domain prefix `proof-carrying-workflows.workflow-bundle\0v1\0` and the complete portable specification bundle rooted at the entrypoint directory. It includes every regular file recursively in UTF-8 path-byte order, including the README, entrypoint, adoption guide, terminology, standards, templates, prompts, and examples. It excludes only package metadata at `package.json` and development tests under `test/**`; this is specification-currentness, not package-build identity. Each file contributes the decimal UTF-8 byte length and bytes of its PCW-root-relative path, then the decimal raw-file byte length and bytes, with tokens NUL-delimited. Symbolic links, non-regular entries, and unsafe paths are rejected. The root catalog sits outside every workflow bundle, so digest updates have no self-reference, timestamp, or absolute-path dependency. Run `npm run test:architecture` to validate the schema and reproduce every digest.

The catalog does not install or resolve PCW. An adopter selects its installation mechanism separately and may bind local policy to these stable workflow coordinates without making repository layout part of the generic specification.

## Workspace packages

The executable prototypes and tested workflow specifications are wired as one private npm workspace. Runtime packages use the consistent `@proof-carrying-workflows/<directory-name>` namespace: `kernel`, `git-adapter`, `composition`, `evidence`, `linked-proof`, `authenticated-provenance`, `external-runtime`, `orchestrator`, `suite-store`, and `suite-checkpoint-anchor`. The adoption and integration packages include `@proof-carrying-workflows/craft-plugin-profile`, `@proof-carrying-workflows/craft-plugin-evidence`, `@proof-carrying-workflows/craft-plugin-suite-store`, `@proof-carrying-workflows/craft-plugin-orchestration`, and the asset-only `@proof-carrying-workflows/agent-ci-integrations`. The audit, documentation, localization, and release specifications use the same namespace and own their executable kernel-mapping tests. Validation-only packages remain private scenario consumers.

From this directory, install the local workspace links and run every package test with:

```sh
npm install --offline
npm test
```

Run the package-boundary check with `npm run test:packages`, or both test layers with `npm run test:all`. The boundary check packs every workspace, installs each package with its complete runtime dependency closure into a fresh temporary consumer without network access, imports every supported library entry point, checks every declared command link, and removes all temporary resources.

Library consumers import supported entry points by package name:

```js
import {evaluate} from '@proof-carrying-workflows/kernel';
import {captureGitTransition} from '@proof-carrying-workflows/git-adapter';
```

All workspace packages remain private unpublished prototypes. This wiring proves local package boundaries; it does not declare a license, registry availability, standalone product readiness, or publication approval.

## Optional Agent and CI Adapters

The portable PCW skill can be copied into an agent's supported skill location, including `.codex/skills/proof-carrying-workflows/` for Codex or `.claude/skills/proof-carrying-workflows/` for Claude Code. These named integrations are thin discovery and transport conveniences only. Repository policy and any preventive tool mediation remain adopter-owned; PCW does not require or rewrite `AGENTS.md` or `CLAUDE.md`. The optional CI template verifies one explicitly named stored run with an already installed `pcw` command and retains canonical JSON output when emitted. Skill discovery, tool-hook outcomes, and artifact retention are not authority, PCW evidence by themselves, actor authentication, signed or externally anchored history, or domain approval.

## First Product Invocation

The private orchestrator introduces one coherent command surface:

```sh
pcw profile validate --profile ./packages/runtime/orchestrator/examples/generic-profile.json
pcw run start --profile <profile.json> --workflow <id> --target <git-worktree> --authority <authority.json> --store <outside-target-path>
pcw run begin --store <path> --run <id> --implementer <declared-id>
pcw run submit --store <path> --run <id> --implementer <same-id> --result <artifact-file>
pcw run validate --store <path> --run <id> --validator <different-id> --decision valid --report <artifact-file>
pcw run verify --store <path> --run <id>
```

The profile and authority are strict portable data. PCW records actor identifiers but does not authenticate them, infer authority, run evidence commands, mutate source, or convert a technical validation into workflow approval. Local event stores remain content-addressed, hash-linked, and unkeyed. The separate suite-checkpoint anchor can authenticate one exact portable suite state against independently retained checkpoint and policy inputs; it does not make the store or later history tamper-proof.

The additive public-anchor version 2 signs a compact commitment instead of publishing the complete checkpoint. It binds the full private checkpoint digest plus a deterministic per-target Merkle root, enabling disclosure of one target leaf and inclusion path without disclosing other targets. The compact public artifact omits the store ID, ledger state, all target/workflow/claim/run IDs, snapshots, and checkpoint payload. A selective proof necessarily reveals the chosen target's state. Its Ed25519 pilot policy requires digest-bound purpose `non-production-pilot`, mandatory expiry, and a separately supplied evaluation time; PCW does not provide trusted time. P-256 is deferred to a future versioned algorithm contract. The required [exact public-artifact review](product/public-artifact-review.md) records the serializer fields, residual exposure, and current synthetic branch contents before any real checkpoint may be published.

The Craft adoption package maps adopter-selected records, typed source/documentation/localization/metadata paths, locales, shared dependencies, and inert recipes into a sanitized inspection report and domain-authority input. The additive Craft evidence bridge can resolve explicit absolute launchers read-only, materialize a strict process-local plan and sanitized proposal, and bind it only against separately supplied execution-authority, linked-authority, and trust-policy digests. The Craft suite-store adapter derives portable target identities, all four workflow expectations, exact applicable lifecycle-record inputs, and same-target or separately reported shared-package dependency proposals. A portable proposal and matching assertion cannot issue a claim by themselves: claim construction reconstructs the proposal and Craft authority from independently retained raw profile/config/report/shared-target inputs, verifies a separately retained authority digest, and requires a separately retained domain-result record/digest. Technical validation never elevates itself. Default contract graphs are filesystem-free, and live inspection is a separate capability with redacted public errors. The optional [synthetic evidence scenario](validation/scenarios/craft-plugin/evidence/) exercises only a disposable candidate-file check. DDEV and Act plans may be materialized with explicit in-container paths but are not executed or claimed as runtime provenance. Ignored lifecycle records remain separate from Git snapshot proof and are current only as observed at their checkpoint. See [`packages/runtime/orchestrator/contract.md`](packages/runtime/orchestrator/contract.md), the [Craft profile family](packages/profiles/craft-plugin/), and the bounded scenarios for exact limits.

## Where This Fits

Proof-Carrying Workflows complements agent methodology and memory systems; it addresses a separate control and verification problem.

| Layer | Question answered |
| --- | --- |
| Skills and methodology, such as [Superpowers](https://github.com/obra/superpowers) | How should the agent work? |
| Persistent agent memory, such as [Hermes memory](https://hermes-agent.nousresearch.com/docs/user-guide/features/memory/) | What should the agent remember across sessions? |
| Proof-Carrying Workflows | What was authorized, what changed, what evidence supports the result, and which claims remain current? |

These layers can integrate: skills guide execution and memory supplies useful context, while Proof-Carrying Workflows provides a vendor-independent proof, governance, and control layer built around immutable authority, snapshot-bound evidence, exact claim invalidation, and independent verification. Skills and memory may inform or propose actions, but they never grant authority or establish proof. The authentication limitations described below still apply.

Workflow specifications remain the governing authorities for their own processes. They consume the kernel; the kernel does not depend on them. Executable components verify explicit records within a bounded versioned model. They do not grant approval, perform work, approve their own output, or replace independent review.

The pure kernel, both bounded Git capture modes, composition and offline verification, bounded POSIX evidence runner, linked proofs, Ed25519 v1 evidence attestations, generic runtime-v2 contracts/supervisor/runtime-role attestation/offline verifier, direct local Docker Engine adapter, local `pcw` orchestrator, generic suite store, authenticated suite-checkpoint anchor, provider-neutral custody chain, compact public-anchor v2, local-Git and private/public-GitHub custody paths, pilot macOS Keychain signer adapter, read-only Craft adoption package, additive Craft evidence bridge, Craft suite-store adapter, assessment smoke, and synthetic evidence verticals are implemented prototypes. The Docker adapter adds a content-addressed launcher cache, exact local-engine/image/tool facts, complete read-only input-tree commitments, hardened one-container execution, and explicit opt-in pilots; its default entry remains pure and its filesystem, inspection, and side-effect capabilities are separate subpaths. The local Docker mechanics pilot completed pass/fail/timeout against an immutable Node image. The first real redirect-manager `composer ci` profile then passed in one PCW-owned network-none container with exact task-owned plugin/vendor/Base/logging inputs, exact PHP/Composer bytes, a genuine v1 evidence artifact, signed v2 observation, clean source repositories, and zero final container/task-root residue. No image was acquired and no live plugin or shared-package byte was mutated. It does not prove the local image's upstream build provenance, a hostile daemon, daemon binary, or host. DDEV remains a human convenience rather than an evidence runtime; `composer ci:full` waits for a new versioned multi-container/internal-network profile; Act is deferred indefinitely. The [runtime pilot gate record](product/runtime-pilot-gates.md) freezes that split. Custody can publish exact compact anchor, head, and full public-policy bytes to local Git or an exact public GitHub repository with expected-head and re-read checks. A protected public-GitHub mechanics pilot published and revalidated a synthetic two-entry v2 chain under expiring non-production Ed25519 policies, then deleted both exportable Keychain items. It proves mechanics only: GitHub credentials remain adopter-owned; remote durability, rollback resistance, trusted time, independent transparency, certification, and domain currentness remain unasserted. The Keychain pilot uses an exportable PKCS8 Ed25519 key in a generic-password item protected at rest; it is explicitly weaker than external-token, HSM, or KMS custody. Signing time, trusted time, HSM/KMS integration, multi-signature policy, independently operated transparency, authenticated run history, hostile-host isolation, automatic suite-store crash recovery, and standalone distribution remain unimplemented. Working-tree capture observes but does not lock a checkout, and no component grants domain currentness, audit closure, or approval. This is not a complete standalone product.
