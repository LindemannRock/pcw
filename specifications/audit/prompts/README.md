# Audit Session Prompts

Use one prompt per user-visible session. Replace every uppercase placeholder before use. Each prompt contains the operational authority boundary for its session and points to the fuller packaged standard.

| Phase | Prompt | Product writes? | Canonical status writes? |
|---|---|---:|---:|
| Start and contract | [start-audit.md](start-audit.md) | No | Audit record only |
| Continue read-only discovery | [continue-discovery.md](continue-discovery.md) | No | Audit record only |
| Present/record owner decision | [owner-review.md](owner-review.md) | No | Audit record only after explicit decision |
| Implement approved batch | [run-approved-fix.md](run-approved-fix.md) | Approved paths only | No |
| Independently revalidate | [revalidate-fix.md](revalidate-fix.md) | No | Main audit only |
| Verify exact commit | [verify-owner-commit.md](verify-owner-commit.md) | No | Main audit only |
| Final seams and closure | [final-seams-and-closure.md](final-seams-and-closure.md) | No | Main audit only |

Never combine audit discovery, fix implementation, and fix acceptance in one session. If a tool cannot preserve these roles, use separate conversations, jobs, or human checkpoints with the same recorded handoffs.
