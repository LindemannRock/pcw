# Release Execution Plan

## Plan identity and scope

- Plan ID/version/digest:
- Previous publication boundary:
- Complete intended release range:
- Accepted release-preparation candidate identity:
- Owner commit or equivalent candidate carrier policy:
- Release mechanism or adapter identity:
- Integration strategy and candidate-to-result identity transformation:
- Publication mechanism or explicitly none:
- Exactly one next action:

## Assignments and authority

| Assignment | Role | Actor or adapter identity | Authority envelope | Required owner approval | Allowed paths/actions | Denied paths/actions | Independence requirement |
|---|---|---|---|---|---|---|---|
| Candidate/package writer | | | | | | | |
| Release-generated automation | | | | | | | |
| Authorized release-adjustment writer | | | | | | | |
| Independent release validator | | | | | | | |
| Commit/integration authority | | | | | | | |
| Publication authority/executor | | | | | | | |

Provider assignment identifiers are evidence selectors only. They do not create
authority or prove actor identity.

## Ordered transitions

| Sequence | Expected transition type | Assignment | Before identity | Expected after identity or relationship | Generated paths | Allowed transformation | Required checks/evidence | Downstream invalidation |
|---|---|---|---|---|---|---|---|---|
| | | | | | | | | |

- Manual adjustment boundaries:
- Undeclared-transition policy: stop closed
- Already dispatched/running/accepted operation policy: await or reconcile; do not duplicate

## Repository and reference relationships

- Expected branch/reference relationships:
- Candidate ancestry or equivalent-delta proof:
- Integration parent/tree/path/mode/byte/digest policy:
- Squash/rebase/cherry-pick mapping policy when applicable:
- Immutable-reference policy, target relationship, or explicitly none:
- Current repository state may advance beyond candidate: YES

## Artifact and publication evidence

- Artifact required: YES / NO
- Artifact identity, manifest, digest, and package/export boundary:
- Artifact provenance relationship:
- Registry/publication required: YES / NO
- Expected version/publication identity:
- Required publication source/ref/artifact relationship:
- Required receipts or sanitized observed evidence:

## Checks, invalidation, and recovery

- Required check at each transition:
- Evidence-reuse unchanged-byte proof:
- Proportional revalidation triggers:
- Failure and cancellation behavior:
- Restart and advanced-state recovery observations:
- Durable records to reconcile automatically:
- Final current/released status rule:
- Exactly one next action or none:

This plan is immutable once execution begins. Expansion, a new transition,
changed assignment, different integration strategy, or wider transformation
requires new authority and a replacement plan checkpoint before execution.
