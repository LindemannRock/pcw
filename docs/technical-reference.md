# PCW technical reference

See the [project guide](../packages/product/cli/README.md) for installation or the [command reference](../packages/product/cli/command-reference.md) for advanced usage. Paths in commands below are relative to the repository root. The run lifecycle commands use placeholders for project-specific inputs.

## Repository layout

- [`packages/core/`](../packages/core/) contains the dependency-free [kernel](../packages/core/kernel/) and provider-neutral [release-version-resolution contracts](../packages/core/release-version-resolution/).
- [`packages/runtime/`](../packages/runtime/) contains the executable Git adapter, explicit [release-version mechanism adapters](../packages/runtime/release-version-adapters/), composition, evidence, linked-proof, authenticated-provenance, generic [external runtime](../packages/runtime/external-runtime/), additive versioned [external profiles](../packages/runtime/external-profiles/), explicit [external-engine adapters](../packages/runtime/external-adapters/), product-facing orchestrator, generic [suite store](../packages/runtime/suite-store/), authenticated [suite checkpoint anchor](../packages/runtime/suite-checkpoint-anchor/), provider-neutral [suite-anchor custody](../packages/runtime/suite-anchor-custody/), explicit [custody adapters](../packages/runtime/custody-adapters/), and explicit [signer adapters](../packages/runtime/signer-adapters/). These packages keep the existing inward dependency direction.
- [`packages/product/`](../packages/product/) contains adopter-facing product composition. The pure [adoption-readiness contract](../packages/product/adoption-readiness/) validates one adopter-owned cross-workflow pre-activation queue without changing kernel, runtime, event, or workflow-lifecycle formats; the [CLI package](../packages/product/cli/) assembles the current bounded command distribution.
- [`integrations/`](../integrations/) contains optional transport adapters. The [agent and CI package](../integrations/agent-ci/) provides one portable Agent Skill and one offline verification template without granting authority.
- [Tests](../tests/) cover repository checks, package isolation and cross-package scenarios.
- [`docs/`](./) contains the standalone [requirements](./requirements.md), [architecture](./architecture.md), [prior-art interoperability decision](./interoperability.md) and [public artifact review](./public-artifact-review.md).
- [`scripts/`](../scripts/) contains [Git hook tools](../scripts/hooks/), [release tooling](../scripts/release/), the [terminal build](../scripts/terminal/) and the [local CI runner](../scripts/act-quality-gates).

## Choosing a workflow

Use the project’s existing rules first. A project can [link optional Markdown guides](../packages/product/cli/command-reference.md#optional-project-guidance) for particular tasks. Ask the owner when the lifecycle stage, evidence location or decision authority is unclear. The generic review works without any linked documents.

## Workspace packages

The executable packages and scenarios share a private npm workspace.

From the repository root, install the local workspace links and run every package test with:

```sh
npm ci
npm test
```

Run the package-boundary check with `npm run test:packages`, or both test layers with `npm run test:all`. The boundary check packs every workspace, installs each package with its complete runtime dependency closure into a fresh temporary consumer without network access, imports every supported library entry point, checks every declared command link, and removes all temporary resources.

Build the standalone CLI from the repository root with `npm run build:standalone -- --output /absolute/output/directory`. The private `@lindemannrock/pcw-cli` workspace builds a separate `@lindemannrock/pcw` distribution. See [installation and upgrade instructions](../packages/product/cli/README.md). It emits one npm archive containing the `pcw` command, complete orchestrator runtime closure, read-only suite inspection and guarded Git observations, run import and scoped claim registration, empty compatibility catalog, built-in generic profile, and a deterministic installed-content manifest. Package-local validation installs only that archive as an exact project-local dependency of an empty offline consumer, initializes and validates installation-v2 state, captures a target snapshot, completes and verifies a distinct-actor run, rejects tampering, upgrades to another exact archive identity, and rolls back. This proves the npm-package-lock-v3 consumer boundary for the tested archive; it is not registry publication, profile migration, automatic domain acceptance or runtime execution through the CLI, adopter activation, or standalone product release.

Library consumers import supported entry points by package name:

```js
import {evaluate} from '@lindemannrock/pcw-kernel';
import {captureGitTransition} from '@lindemannrock/pcw-git-adapter';
```

The workspace packages are private npm packages. Only the separately assembled `@lindemannrock/pcw` archive is intended for standalone installation. This wiring proves local package boundaries; it does not declare registry availability, standalone product readiness, or publication approval.

## Try it with real Git history

This example creates two temporary Git repositories: a shared package and a consumer. The consumer's claim depends on source files in both repositories. The example changes the shared package twice and leaves the consumer untouched.

From a checkout of this repository, with Git 2.29 or newer, a current security patch of a supported Node.js LTS line (minimum 22), npm and a POSIX filesystem:

```sh
npm ci --ignore-scripts
node --input-type=module -e '
import { runDisposableBaseFanoutScenario } from "./tests/scenarios/suite-store-governance/src/fanout.mjs";
const { unrelated, matching, consumer } = await runDisposableBaseFanoutScenario();
console.log("Base README:", unrelated.evaluation.results[0].status);
console.log("Base source:", matching.evaluation.results[0].status);
console.log("Consumer unchanged:", consumer.unchanged);
'
```

```text
Base README: current
Base source: invalidated
Consumer unchanged: true
```

The first edit changes `README.md`, outside the declared scope. The second changes `src/shared.mjs`, which the claim depends on. PCW can explain why the result changed without rerunning the original review.

This [demonstration](../tests/scenarios/suite-store-governance/) uses the repository's suite-store library. It cleans up its temporary repositories and store. It doesn't inspect your project or issue a certificate.

## Optional agent and CI integrations

The portable PCW skill can be copied into an agent's supported skill location, including `.agents/skills/proof-carrying-workflows/` for Codex or `.claude/skills/proof-carrying-workflows/` for Claude Code. These named integrations are thin discovery and transport conveniences only. Repository policy and any preventive tool mediation remain adopter-owned; PCW does not require or rewrite `AGENTS.md` or `CLAUDE.md`. The optional CI template verifies one explicitly named stored run with an already installed `pcw` command and retains canonical JSON output when emitted. Skill discovery, tool-hook outcomes, and artifact retention are not authority, PCW evidence by themselves, actor authentication, signed or externally anchored history, or domain approval.

## Run lifecycle reference

Run these commands from the PCW installation directory with the local executable. Set the variables to the approved profile, workflow, target, authority file and external store. Use the returned run ID for the remaining steps. Each actor runs only their own authorized step. Use `valid` or `invalid` for the independent validator’s decision.

```sh
npx pcw profile validate --profile "$PROFILE"
npx pcw run start --profile "$PROFILE" --workflow "$WORKFLOW" --target "$TARGET" --authority "$AUTHORITY" --store "$RUNS"
npx pcw run begin --store "$RUNS" --run "$RUN_ID" --implementer "$IMPLEMENTER"
npx pcw run submit --store "$RUNS" --run "$RUN_ID" --implementer "$IMPLEMENTER" --result "$RESULT"
npx pcw run validate --store "$RUNS" --run "$RUN_ID" --validator "$VALIDATOR" --decision "$DECISION" --report "$REPORT"
npx pcw run verify --store "$RUNS" --run "$RUN_ID"
```

The profile and authority are strict portable data. PCW records actor identifiers but does not authenticate them, infer authority, run evidence commands, mutate source, or convert a technical validation into workflow approval. Local event stores remain content-addressed, hash-linked, and unkeyed. The separate suite-checkpoint anchor can authenticate one exact portable suite state against independently retained checkpoint and policy inputs; it does not make the store or later history tamper-proof.

The additive public-anchor version 2 signs a compact commitment instead of publishing the complete checkpoint. It binds the full private checkpoint digest plus a deterministic per-target Merkle root, enabling disclosure of one target leaf and inclusion path without disclosing other targets. The compact public artifact omits the store ID, ledger state, all target/workflow/claim/run IDs, snapshots, and checkpoint payload. A selective proof necessarily reveals the chosen target's state. Its Ed25519 pilot policy requires digest-bound purpose `non-production-pilot`, mandatory expiry, and a separately supplied evaluation time; PCW does not provide trusted time. P-256 is deferred to a future versioned algorithm contract. The required [exact public-artifact review](./public-artifact-review.md) records the serializer fields, residual exposure, and current synthetic branch contents before any real checkpoint may be published.

## Where This Fits

Proof-Carrying Workflows complements agent methodology and memory systems; it addresses a separate control and verification problem.

| Layer | Question answered |
| --- | --- |
| Skills and methodology, such as [Superpowers](https://github.com/obra/superpowers) | How should the agent work? |
| Persistent agent memory, such as [Hermes memory](https://hermes-agent.nousresearch.com/docs/user-guide/features/memory/) | What should the agent remember across sessions? |
| Proof-Carrying Workflows | What was authorized, what changed, what evidence supports the result, and which claims remain current? |

These layers can integrate: skills guide execution and memory supplies useful context, while Proof-Carrying Workflows provides a vendor-independent proof, governance, and control layer built around immutable authority, snapshot-bound evidence, exact claim invalidation, and independent verification. Skills and memory may inform or propose actions, but they never grant authority or establish proof. PCW records declared actor IDs. It does not authenticate the people behind them.

Workflow specifications remain the governing authorities for their own processes. They consume the kernel; the kernel does not depend on them. Executable components verify explicit records within a bounded versioned model. They do not grant approval, perform work, approve their own output, or replace independent review.
