# Use PCW with an agent or CI

After installing PCW in your project, ask your agent a question.

> What changed since the last review? Tell me what still holds and what needs my decision. Don’t change anything.

The agent needs access to the intended checkout and its saved records. These optional integrations do not change authority, proof meaning or review rules.

## Set up the agent skill

Copy or link the [complete skill folder](skill/proof-carrying-workflows/) to the location your agent uses.

| Consumer | Repository-local destination |
| --- | --- |
| Codex | `.agents/skills/proof-carrying-workflows/` |
| Claude Code | `.claude/skills/proof-carrying-workflows/` |

Start a new session from the project root and check that the agent lists `proof-carrying-workflows` among its available skills.

For a personal setup, use your agent’s user-level skills directory. No `AGENTS.md` or `CLAUDE.md` change is required. Both files remain adopter-owned repository policy.

The skill checks connected certificates first, then uses the relevant task and evidence. An unconnected project may have review history elsewhere. It never grants permission to edit, sign off or publish.

## Verify a run in CI

The [GitHub Actions template](ci/github-actions/verify-existing-run.yml) expects a runner with the approved `pcw` executable on its PATH, access to the run store and a run ID. It runs `pcw run verify` and retains the JSON report when available, including verification failures.

Verification checks the history supplied to the runner. Keep an independent checkpoint if you need to detect rollback. The template does not install PCW, execute the project’s tests or advance the run.
