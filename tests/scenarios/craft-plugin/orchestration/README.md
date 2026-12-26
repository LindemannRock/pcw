# Craft Plugin Orchestration

This unpublished validation package composes the read-only Craft plugin profile with the generic run orchestrator for one deliberately narrow case: an assessment-only audit lifecycle. It inspects an independent Craft plugin repository, constructs a profile-bound domain-authority payload, records an explicit no-completion handoff, re-inspects through a distinct declared validator, reaches the orchestrator's technical `validated` state, and verifies the stored run through a target-free offline entry point.

The assessment uses audit mode `complete` only when the adopter configuration binds an unambiguous product-source selector set. That mode describes the externally authorized audit shape, not work performed by this smoke. The result states that no source scan, check execution, evidence production, domain audit completion, approval, release readiness, or publication decision occurred.

All run-store content is created beneath a fresh temporary directory outside the target and removed on success, rejection, failure, or interruption. Target preservation compares exact before/after status plus a recursive inventory of bytes, modes, sizes, and modification times, including Git administrative state and ignored local records. Symbolic links are recorded as link objects with bounded digests of their raw link payloads; they are never followed or dereferenced. An in-target referent is inventoried independently through its own directory entry. This proves link identity, not the contents or state of any external referent. Portable output contains only counts and digests, never a target, link target, or store path.

The command is opt-in and requires an explicit independent workspace, repository-relative target, and strict adoption configuration:

```sh
pcw-craft-assessment-smoke \
  --workspace-root /path/to/workspace \
  --plugin-target plugins/example-plugin \
  --adoption /path/to/adoption.json
```

It runs no candidate command, shell, DDEV, Composer, Act, evidence plan, network request, or mutation. It does not authenticate the declared implementer or validator, sign the run, authenticate runner provenance, or externally anchor the store head. The orchestrator's documented unkeyed valid-tail removal and full-history replacement limits remain unchanged. Evidence-plan materialization is intentionally deferred.
