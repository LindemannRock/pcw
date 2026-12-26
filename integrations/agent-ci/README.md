# Agent and CI Integrations

This unpublished asset package contains optional thin integrations for Proof-Carrying Workflows. They make the existing `pcw` contract easier to discover or invoke; they do not change authority, proof meaning, lifecycle rules, actor authentication, or domain approval.

For local work, start with `./node_modules/.bin/pcw request --help` in the verified installation directory. The menu and agents share a checkout's review history. A confirmed failure remains a failure. The CI template below applies to separate explicit runs.

## Portable agent skill

[`skill/proof-carrying-workflows/`](skill/proof-carrying-workflows/) is the canonical portable Agent Skill. Copy or link the complete folder into the location supported by the consuming agent:

| Consumer | Repository-local destination |
| --- | --- |
| Codex | `.codex/skills/proof-carrying-workflows/` |
| Claude Code | `.claude/skills/proof-carrying-workflows/` |

Use an equivalent user-level destination when the consumer supports one. This package does not install the skill or alter live agent configuration.

No `AGENTS.md` or `CLAUDE.md` change is required. Those files remain adopter-owned repository policy. Installing the skill in the agent's supported location only makes the portable coordination instructions discoverable; it does not grant the agent permission to mutate a PCW run.

## Offline CI verification

[`ci/github-actions/verify-existing-run.yml`](ci/github-actions/verify-existing-run.yml) is a neutral GitHub Actions template for an environment where an approved installation mechanism has already made `pcw` available. It accepts an explicit store path and run ID, performs only `pcw run verify`, and retains canonical JSON output from runner temporary storage when the command emits it, including a structured verification failure.

The template deliberately does not install packages, start or advance a run, execute candidate commands, contact an AI provider, or use API credentials. Adapt the runner selection and approved PCW installation outside the verification step. A retained workflow artifact is convenient diagnostic output; it is not an external run-head anchor, authenticated actor statement, signed provenance record, domain approval, or proof of publication readiness.
