# Proof-Carrying Workflows

**Your agent said it was done. Is it still true?**

Proof-Carrying Workflows (PCW) helps you check whether an earlier review still applies to the code you have today. It records what was authorized, what changed and what evidence supported the result.

## Why I built it

I maintain more than twenty Craft CMS plugins at LindemannRock. Before a release, I need to know whether the audit is closed, the documentation matches the product and the translations are complete.

Those checks take time, so I keep the results. But many plugins share a base package. I can change that package on Monday and open a plugin on Friday to find every checklist still says “done”. Which checks can I trust?

Think of a house after an inspection. Repainting a bedroom shouldn't invalidate the kitchen's electrical inspection. Rewiring the kitchen should. The certificate on the wall looks the same either way.

I built PCW to make that distinction visible. **An invalidated review doesn't mean the code is broken. It means the old evidence no longer answers the question.**

## Development status

PCW is in active development. During 0.x, commands and record formats may change. Pin the version you use and check the [upgrade instructions](packages/product/cli/installation-contract.md#upgrade-and-rollback) before switching versions.

You can try the CLI in a Git project without Craft CMS. The [Craft plugin pilots](product/runtime-pilot-gates.md) tested specific checks and shared dependency changes, not an entire release process. Other projects need their own checks, evidence requirements and approval rules. We haven't verified end-to-end adoption across other ecosystems yet.

## See it happen

This example creates two temporary Git repositories: a shared package and a consumer. The consumer's claim depends on source files in both repositories. The example changes the shared package twice and leaves the consumer untouched.

From a checkout of this repository, with Git, Node.js 22 or newer and npm:

```sh
npm ci --ignore-scripts
node --input-type=module -e '
import { runDisposableBaseFanoutScenario } from "./validation/scenarios/suite-store-governance/src/fanout.mjs";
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

This [demonstration](validation/scenarios/suite-store-governance/) uses the repository's suite-store library. It cleans up its temporary repositories and store. It doesn't inspect your project or issue a certificate.

## What you can use today

- **CLI:** [Install `pcw` in a project](packages/product/cli/README.md), verify the installation, capture a Git snapshot and record a run from authorization through submission and separate review. See the [run lifecycle](packages/runtime/orchestrator/README.md).
- **Library:** The [suite store](packages/runtime/suite-store/) evaluates claims against recorded changes, including changes in shared dependencies. This isn't yet a one-command status report in the CLI.
- **Workflow guides:** Use the specifications below to plan reviews, decide what evidence to collect and hand work between people or agents. Installing the CLI doesn't automatically run these workflows.

| Workflow | Question it helps you answer |
| --- | --- |
| [Audit](specifications/audit/) | Did an independent reviewer verify the approved fix against the reported behavior? |
| [Documentation](specifications/documentation/) | Do the instructions still match what users can do? |
| [Localization](specifications/localization/) | Which translations need another look after a source change? |
| [Release](specifications/release/) | Which publication targets are ready, and which are still pending? |

## Working with agents and CI

A skill tells an agent how to work. CI runs checks. PCW connects a result to the scope, code and evidence it was based on. You can use the [optional agent skill and CI template](integrations/agent-ci/) or work directly with the CLI.

PCW checks the dependencies you declare. If a review leaves out a shared package, PCW won't discover that omission for you. It also can't tell whether a passing test covered the right customer behavior. That still takes engineering judgment.

PCW can reject a submitted result. It doesn't prevent an agent from editing files, authenticate a person from a name, or grant permission to publish.

## Documentation and contributing

- [Installation, upgrades and rollback](packages/product/cli/installation-contract.md)
- [Technical reference](product/technical-reference.md) · [Architecture](product/architecture.md) · [Design decisions](product/interoperability.md)
- [Craft CMS plugin integration](packages/profiles/craft-plugin/) · [Runtime pilot results](product/runtime-pilot-gates.md)
- [Contributing and running the tests](CONTRIBUTING.md)

## Support

- **Questions, bugs and feature requests:** [GitHub Issues](https://github.com/LindemannRock/proof-carrying-workflows/issues)
- **Email:** [support@lindemannrock.com](mailto:support@lindemannrock.com)
- **Security:** Please [report vulnerabilities privately](SECURITY.md) or email [security@lindemannrock.com](mailto:security@lindemannrock.com).

## License

Copyright (c) 2026 LindemannRock. Licensed under the [MIT License](LICENSE).

---

Developed by **Bilal Harry Lindemann** at [LindemannRock](https://lindemannrock.com).
