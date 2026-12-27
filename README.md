# Proof-Carrying Workflows

**Which parts of yesterday’s review still apply to today’s code?**

Proof-Carrying Workflows (PCW) helps people and coding agents pick up work across sessions. It records the request, the inputs that were checked and the evidence behind a decision. When code changes, PCW can flag the reviews that depend on it.

## Start with a question

Once [PCW is installed](packages/product/cli/README.md#install-in-a-project), ask your agent to check the project.

> Where did we leave off? Tell me what still holds, what needs another look and what you need from me. Don’t change anything.

Or give it a specific task.

> We changed the shared tax calculation. Which checks should we repeat before release?

An agent with access to the project can inspect the saved records and compare them with the current checkout. It should tell you when history is missing, a check was blocked or a decision still belongs to you.

## How a change affects a review

Imagine a shop where checkout and receipts use the same tax calculation. Product search is independent.

| Change | What needs another look |
| --- | --- |
| Edit a README outside the reviewed files | The earlier reviews still apply. |
| Change the shared tax calculation | Recheck checkout and receipts. The search review still applies. |
| Switch to another branch with identical files | Confirm the task belongs on that branch before continuing. |

PCW uses the dependencies and scope your project records. An outdated review means the evidence needs another look. The code may still work.

Try the example yourself with `npx pcw demo` from the installation directory. The demo uses fictional data and leaves your project untouched.

## Choose how to work

- **With an agent** — [Set up the optional skill](integrations/agent-ci/) for Codex or Claude Code. A new session can recover saved progress when it has access to the same private records.
- **In a terminal** — [Install PCW and open the guided menu](packages/product/cli/README.md). Use `npx pcw status` for a summary or `npx pcw help` for command help.
- **With a team** — [Connect an existing suite](packages/product/cli/command-reference.md#connect-an-existing-suite). Share the rules you choose and keep private evidence with its authorized readers.

Your project decides who may edit, approve or publish. PCW records the evidence and decisions supplied to it. A passing test alone cannot close an audit.

## Project status

PCW is in active development. During 0.x, commands and record formats may change. Pin the version you use and read the [upgrade instructions](packages/product/cli/installation-contract.md#upgrade-and-rollback) before switching versions.

## Documentation and contributing

- [Command reference](packages/product/cli/command-reference.md) · [Technical reference](docs/technical-reference.md)
- [Requirements](docs/requirements.md) · [Architecture](docs/architecture.md) · [Interoperability](docs/interoperability.md)
- [Contributing](CONTRIBUTING.md) · [Repository tests](tests/) · [Example with real Git history](docs/technical-reference.md#try-it-with-real-git-history)

## Support

- **Questions, bugs and feature requests:** [GitHub Issues](https://github.com/LindemannRock/proof-carrying-workflows/issues)
- **Email:** [support@lindemannrock.com](mailto:support@lindemannrock.com)
- **Security:** Please [report vulnerabilities privately](SECURITY.md) or email [security@lindemannrock.com](mailto:security@lindemannrock.com).

## License

Copyright (c) 2026 LindemannRock. Licensed under the [MIT License](LICENSE).

---

Created by **Bilal Harry Lindemann** at [LindemannRock](https://lindemannrock.com).
