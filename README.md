# Proof-Carrying Workflows

**Your agent said it was done. Is it still true?**

Proof-Carrying Workflows (PCW) helps you check whether an earlier review still applies to the code you have today. It records what was authorized, what changed and what evidence supported the result.

## Why we built PCW

At LindemannRock, we maintain more than twenty Craft CMS plugins. Before a release, we need to know whether the audit is closed, the documentation matches the product and the translations are complete.

Those checks take time, so we keep the results. Many of our plugins share a base package. If we change that package on Monday, every plugin’s checklist might still say “done” on Friday. Which results can we still trust?

Think of a house after an inspection. Repainting a bedroom shouldn't invalidate the kitchen's electrical inspection. Rewiring the kitchen should. The certificate on the wall looks the same either way.

We built PCW to make that distinction visible. **An invalidated review doesn't mean the code is broken. It means the old evidence no longer answers the question.**

## Development status

PCW is in active development. During 0.x, commands and record formats may change. Pin the version you use and check the [upgrade instructions](packages/product/cli/installation-contract.md#upgrade-and-rollback) before switching versions.

You can try the CLI in a Git project without Craft CMS. The [Craft plugin pilots](docs/runtime-pilot-gates.md) tested specific checks and shared dependency changes, not an entire release process. Other projects need their own checks, evidence requirements and approval rules. We haven't verified end-to-end adoption across other ecosystems yet.

## Where to start

With the [local CLI installed](packages/product/cli/README.md#install-in-a-project), ask your agent which reviews still apply to the intended checkout. For an existing suite, use [recorded claims](packages/product/cli/README.md#check-recorded-claims) and [live comparisons](packages/product/cli/README.md#check-the-working-trees-too) with the approved inputs. Plain `pcw status` reports local setup and saved work. A [configured suite](packages/product/cli/README.md#connect-an-existing-suite) also checks recorded claims and live checkouts. A fresh clone needs its own private connection.

For a concise update, ask your agent “Where did we leave off, what still holds and what needs my decision? Don't change anything.” Use the project's own rules and records. A short handoff can follow this format.

> Give the owner a short handoff. Aim for 120 words, keeping required evidence even if you need more room.
> - Lead with the outcome and any decision needed now. Name the candidate and what still holds.
> - Separate technical checks, private record comparisons and project decisions. Include exits, blocked checks, simulated evidence and coverage limits.
> - Explain what remains open and why. End with one permitted next step and who owns it. Leave detailed logs and commands for follow-up.

For [a saved local request](packages/product/cli/README.md#continue-a-local-request), you can switch between the menu and an agent on the same checkout. Start with `./node_modules/.bin/pcw status --json` in the installation directory. Inspect only the relevant request. A reviewer can confirm a failure, so read the reported behavior separately from the verdict.

For an optional [guided review](packages/product/cli/README.md#guided-start), run `npx pcw` and choose **Try the demo** or **Set up PCW here**. Save a request for one behavior and reopen it with `npx pcw resume`. Owner approval, investigation and independent review are separate steps. Local decisions do not automatically register suite claims. Run `npx pcw doctor` for setup diagnostics.

## See it happen

Choose **Try the demo** in `npx pcw`. Would changing a shop’s tax rate affect checkout, receipts or product search? Try it, then compare a documentation edit. `npx pcw demo` opens the exercise directly, or shows both outcomes when output is redirected. The simulation uses PCW’s evaluator with fictional data, not real shop tests. `npx pcw demo --json` keeps the original single-consumer example for scripts.

### Try it with real Git history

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

This [demonstration](tests/scenarios/suite-store-governance/) uses the repository's suite-store library. It cleans up its temporary repositories and store. It doesn't inspect your project or issue a certificate.

## What you can use today

- **CLI:** [Install `pcw` in a project](packages/product/cli/README.md), verify the installation, capture a Git snapshot and record a run from authorization through submission and separate review. See the [run lifecycle](packages/runtime/orchestrator/README.md).
- **Live comparison:** [Compare your checkout](packages/product/cli/README.md#has-my-checkout-changed) with a saved snapshot using `pcw target compare`. No store is required. This checks one Git working tree, not the quality or scope of a review.
- **Suite tracking:** [Record committed changes](packages/product/cli/README.md#track-committed-changes) across repositories with preview-first `pcw suite init` and `pcw suite observe`. These commands do not issue claims.
- **Dependency review:** [Find direct npm and Composer dependencies](packages/product/cli/README.md#discover-declared-dependencies) with `pcw discover --target .` and compare local packages against a draft scope.
- **Reviewed claims:** [Import an accepted run and register its separately reviewed scope](packages/product/cli/README.md#register-a-reviewed-claim) with `pcw suite import` and `pcw suite claim`.
- **Status:** [Resume a review or inspect recorded claims](packages/product/cli/README.md#continue-in-another-session) with `pcw status`. A run tells you what happened. A [suite store](packages/runtime/suite-store/) and [an approved list of required claims](packages/product/cli/README.md#check-recorded-claims) evaluated at a saved checkpoint tell you which results still hold through the last recorded changes. Add [local package mappings](packages/product/cli/README.md#check-dependencies-during-handoff) to flag scope gaps. Add [live checkout comparisons](packages/product/cli/README.md#check-the-working-trees-too) with `--live ID=DIR` to see whether those observations still match your files.
- **Workflow guides:** Use the specifications below to plan reviews, decide what evidence to collect and hand work between people or agents. The CLI ships all four guides. Its default profile runs a single scoped `review`. Your project chooses which guides to follow and who can close the work.

| Workflow | Question it helps you answer |
| --- | --- |
| [Audit](specifications/audit/) | Did an independent reviewer verify the approved fix against the reported behavior? |
| [Documentation](specifications/documentation/) | Do the instructions still match what users can do? |
| [Localization](specifications/localization/) | Which translations need another look after a source change? |
| [Release](specifications/release/) | Which publication targets are ready, and which are still pending? |

## Working with agents and CI

To prepare a review, use [the draft commands](packages/product/cli/README.md#register-a-reviewed-claim) to fill in IDs and digests from your approved scope and stored history. Approval remains a separate decision.

For a separate external run, give the next session the run ID, access to the same store, and the approved scope. Ask it to run `pcw status --store "$RUNS" --run "$RUN_ID" --json`. For a [guarded handoff](packages/product/cli/README.md#check-a-saved-handoff), pass the saved event digest and expected writer separately. A chat-only assistant can interpret a reviewed copy of the report, but cannot refresh it or act on the repository without access.

A skill tells an agent how to work. CI runs checks. PCW connects a result to the scope, code and evidence it was based on. The [optional agent skill and CI template](integrations/agent-ci/) live in the source repository. The installed CLI includes the workflow guides. Package READMEs document individual components for contributors. Load only the guide needed for the task.

PCW checks the dependencies you declare. Manifest checks can flag some missing direct dependency mappings. They cannot establish that coverage is complete. PCW also can't tell whether a passing test covered the right customer behavior. That still takes engineering judgment.

PCW can reject a submitted result. It doesn't prevent an agent from editing files, authenticate a person from a name, or grant permission to publish.

## Documentation and contributing

- [Installation, upgrades and rollback](packages/product/cli/installation-contract.md)
- [Repository tests](tests/) · [Optional agent and CI integrations](integrations/agent-ci/)
- [Technical reference](docs/technical-reference.md) · [Architecture](docs/architecture.md) · [Design decisions](docs/interoperability.md)
- [Craft CMS plugin integration](packages/profiles/craft-plugin/) · [Runtime pilot results](docs/runtime-pilot-gates.md)
- [Contributing and running the tests](CONTRIBUTING.md)

## Support

- **Questions, bugs and feature requests:** [GitHub Issues](https://github.com/LindemannRock/proof-carrying-workflows/issues)
- **Email:** [support@lindemannrock.com](mailto:support@lindemannrock.com)
- **Security:** Please [report vulnerabilities privately](SECURITY.md) or email [security@lindemannrock.com](mailto:security@lindemannrock.com).

## License

Copyright (c) 2026 LindemannRock. Licensed under the [MIT License](LICENSE).

---

Created by **Bilal Harry Lindemann** at [LindemannRock](https://lindemannrock.com).
