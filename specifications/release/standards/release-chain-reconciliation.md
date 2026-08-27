# Release-Chain Reconciliation

## Distinct release identities

A release run records these identities separately when applicable:

1. previous publication boundary;
2. complete intended release range;
3. accepted release-preparation candidate or bounded candidate delta;
4. owner commit carrying that candidate;
5. release-generated metadata transitions;
6. separately authorized release adjustments;
7. integration result;
8. immutable release reference;
9. built artifact identity;
10. registry or publication identity; and
11. final reconciled lifecycle state.

The complete release range is not the final preparation batch. The accepted
candidate commit need not remain current repository state after declared release
execution. Optional reference, artifact, and publication identities are required
only when the persisted plan declares them.

## Persist the execution plan before execution

Before any release-chain transition, freeze a
[release execution plan](../templates/release-execution-plan.md). The adopter or
individual run declares the mechanism or adapter identity, integration strategy
and identity transformation, publication mechanism, assignments, ordered
transition types, generated paths, allowed metadata transformations, manual
adjustment boundaries, approvals, expected repository or reference
relationships, immutable-reference policy, artifact requirements, publication
evidence, checks, invalidation, recovery, and exactly one next action.

The generic workflow does not select a provider, ecosystem, forge, registry,
branching strategy, release tool, integration style, immutable-reference type, or
publication destination. An adopter may choose any of them while preserving this
contract. A run with no immutable repository reference, external artifact, or
registry declares those facts as absent rather than inventing evidence.

## Authority precedes mechanism

An execution adapter observes or performs a declared mechanism; it does not grant
authority. Accept a transition only when it matches all of:

- the persisted plan and exact sequence position;
- the assigned actor or adapter;
- an applicable authority envelope retained before execution;
- exact allowed path selectors, actions, modes, and transformation purpose;
- every required owner approval;
- the declared ancestry, reference, integration, artifact, and publication
  relationships; and
- required checks and evidence.

A configured automated transformation may proceed without another interactive
approval only when its exact authority, assignment, path, action, and
transformation boundary were already persisted. A commit message, path pattern,
tool signature, provider label, or similarity to a prior release never creates
authority. Undeclared transitions stop closed. Approval cannot be invented or
backdated during recovery.

## Transition evidence

Record each transition in
[release-chain-transitions.tsv](../templates/release-chain-transitions.tsv) with
its sequence, type, assignment, authority envelope, before/after identities,
exact changed paths and modes, purpose, checks/evidence, downstream invalidation,
and disposition.

Keep these change classes separate:

- the accepted product or source candidate;
- generated release metadata;
- explicitly authorized release adjustments; and
- unexpected product, dependency, package, or source changes.

An allowed metadata normalization is bounded to its configured path and exact
transformation. It does not authorize other fields in that file, another path,
or arbitrary source editing. Generated output from the wrong assignment or
adapter rejects even when its bytes look plausible.

## Integration diversity

The adopter may declare direct fast-forward, merge-commit, squash,
rebase/cherry-pick, generated-release-commit, or external immutable-artifact
integration without a repository tag. These are supported identity
transformations, not defaults.

For ancestry-preserving strategies, prove the declared parent and reachability
relationships. For squash, rebase, or cherry-pick, prove the declared mapping
from the accepted candidate delta and every authorized later transition to the
integration tree, paths, modes, bytes, and digests. For an external artifact,
prove its source/export boundary and artifact provenance. A different observed
strategy rejects even when it produces similar files.

## Advanced-state recovery

When the coordinator resumes after release execution has advanced:

1. reload canonical coordination, readiness, release-plan, authority, and
   applicable lifecycle records;
2. observe the repository, references, artifacts, and publication state through
   declared adapters;
3. locate the accepted candidate commit or equivalent candidate identity without
   assuming current state is that candidate;
4. prove the candidate's exact parent, tree or content identity, paths, modes,
   bytes, and canonical delta digest;
5. reconstruct every later transition in deterministic order;
6. match every transition to the plan, assignment, authority envelope, approvals,
   and expected relationships;
7. verify the final integration, immutable reference, artifact, and publication
   identities that the plan requires;
8. reuse still-current evidence and revalidate invalidated evidence
   proportionally;
9. reconcile every applicable durable lifecycle record automatically; and
10. retain exactly one next action, or none when the declared lifecycle is
    complete.

Repository and provider evidence should locate discoverable history. Do not ask
the owner which historical session or commit performed a step when declared
evidence can establish it. Conversation history is not recovery state. An
already dispatched, running, or accepted release operation is awaited or
reconciled, never dispatched again.

## Evidence reuse and invalidation

Verified release-only advancement does not force complete package gates to rerun.
Reuse requires exact proof that accepted runtime/package bytes, dependency
requirements and resolution, applicable constraints, required extensions, and
relevant tooling remain unchanged.

Revalidate proportionally when runtime or dependency bytes changed, generated
metadata affects packaged behavior, artifact composition differs, an authorized
transformation invalidates a check, or ancestry, tree, path, mode, byte, digest,
reference, artifact, or publication evidence disagrees. An unexpected or
unauthorized product/package change blocks reconciliation.

## Artifact and publication reconciliation

When the plan includes external artifacts or publication, record source/reference
identity, artifact manifest or digest, package-boundary or export result,
registry/destination version, publication source, publication state, and the
provenance relationship between them. Verify the published source and artifact
against the declared integration identity. Git or another repository identity is
not sufficient by itself.

Do not require an artifact, registry, or repository tag when the plan has none.

## Durable records and role boundaries

After successful normal completion or recovery, reconcile the release record and
every applicable audit, documentation, localization, or adopter-defined durable
record. Record candidate binding, ordered transitions, final integration,
reference/artifact/publication identities, reused and revalidated evidence,
final current or released status, and exactly one next action or none. A record
must not remain awaiting commit, push, integration, or publication when accepted
current evidence proves a later state. Git cleanliness does not prove record
currentness.

The coordinator reconstructs and routes state but cannot invent approval,
authorize an unknown transition, validate its own implementation, manufacture
provenance, or publish. Candidate/package writers, release-generated automation,
authorized adjustment writers, independent validators, commit/integration
authority, and publication authority remain distinct assignments. One actor may
hold different roles at different times only when the persisted authority and
required independence remain provable. An implementer or release automation
cannot independently accept its own result.
