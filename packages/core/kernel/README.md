# Proof Workflow Kernel

This package is a dependency-free, read-only evaluator for proof-carrying workflow records. It compares an explicit repository transition, an externally recorded authorization, a declared change set and its evidence, and independently snapshot-bound claims. It emits one deterministic JSON decision.

The kernel does not decide whether work should be authorized. Approval remains external. The kernel only verifies that a recorded authorization matches the transition baseline and that submitted changes and evidence stay within that record.

The package requires Node.js 22 or newer, uses ESM, has no runtime or test dependencies, and is marked private. It follows the standalone [product requirements](../../../product/requirements.md) and [architecture](../../../product/architecture.md). The [standalone CLI](../../product/cli/README.md) bundles the kernel. The commands below are for contributors working in this repository, not commands exposed by `pcw`.

## Object model

The CLI consumes four JSON objects. Every object has a version so a future contract can be introduced without silently changing version 1 semantics. Version 1 models an explicit transition and typed path selectors. Old ambiguous fields, including the former string-array selector fields, are unknown and rejected rather than treated as aliases.

### Repository state

```json
{
  "version": "1",
  "baselineSnapshot": "git:8f4c2a1",
  "resultSnapshot": "git:b73d901"
}
```

The endpoints identify the repository content state before and after the evaluated change. Snapshot identifiers are opaque, non-empty values containing only letters, digits, `.`, `_`, `:`, `+`, or `-`. Provider event or commit identities belong in provenance outside this contract rather than redefining content-state identity. The kernel does not query a repository or prove that an identifier exists. The neighboring [Git adapter](../../runtime/git-adapter/) emits `git-tree:<objectFormat>:<treeObjectId>` content snapshots and retains commit identities separately.

### Authorization

```json
{
  "version": "1",
  "id": "auth:audit-fix:PARSER-001",
  "baselineSnapshot": "git:8f4c2a1",
  "allowedPathSelectors": [
    {"kind": "glob", "value": "packages/example-plugin/src/**"},
    {"kind": "path", "value": "packages/example-plugin/templates/{{?table}}*.mjs"}
  ],
  "deniedPathSelectors": [
    {"kind": "glob", "value": "packages/example-plugin/src/migrations/**"}
  ],
  "allowedActions": ["add", "modify"],
  "requiredEvidence": ["regression-tests"]
}
```

The authorization baseline must equal `repositoryState.baselineSnapshot`; otherwise evaluation rejects with `authorization.baseline-mismatch`. Version 1 recognizes the actions `add`, `modify`, and `delete`. A change is in scope only when its path matches at least one allowed selector, no denied selector, and an allowed action. Denied selectors always produce a violation even if an allowed selector also matches. Empty allowed-selector or action lists authorize nothing; an empty denied-selector list denies nothing.

### Change set and evidence

```json
{
  "version": "1",
  "baselineSnapshot": "git:8f4c2a1",
  "resultSnapshot": "git:b73d901",
  "changes": [
    {"path": "packages/example-plugin/src/services/Parser.mjs", "action": "modify"}
  ],
  "evidence": [
    {"id": "regression-tests", "result": "pass", "resultSnapshot": "git:b73d901"}
  ]
}
```

The change-set endpoints independently match the repository endpoints. A mismatch produces `change-set.baseline-snapshot-mismatch` or `change-set.result-snapshot-mismatch` with supplied and evaluated endpoint values.

Version 1 defines `changes` as the complete final add/modify/delete manifest between its change-set endpoints. Identical change-set baseline and result snapshots therefore require an empty manifest; a nonempty manifest rejects with `change-set.nonempty-identical-snapshots`. Distinct change-set snapshots require at least one change; an empty manifest rejects with `change-set.empty-distinct-snapshots`. These are relational evaluation violations rather than structural contract errors.

Evidence results are `pass` or `fail`. Every required evidence ID must be present exactly once, pass, and equal `repositoryState.resultSnapshot`. Missing, failed, and stale evidence have distinct statuses and violation codes. Failure has precedence: a failed record is `failed` even if its result snapshot is also stale. Stale violations report `suppliedResultSnapshot` and `evaluatedResultSnapshot` explicitly.

Evidence is a caller declaration. The kernel does not execute commands or independently prove that a check ran.

### Claims

```json
{
  "version": "1",
  "claims": [
    {
      "id": "audit-area-parser-closed",
      "state": "current",
      "snapshot": "git:8f4c2a1",
      "pathDependencySelectors": [
        {"kind": "glob", "value": "packages/example-plugin/src/services/**"}
      ]
    }
  ]
}
```

Claims retain their independent `snapshot` anchor and declared `current` or `stale` state. Each claim result includes `sourceSnapshot`, `evaluatedSnapshot`, status, matched paths, and deterministic reasons:

- `declared-stale`: a declared-stale claim remains stale regardless of its anchor.
- `already-current-at-result`: a current claim on the repository result remains current and is not invalidated by the transition that produced that result. This also governs equal baseline and result snapshots.
- `snapshot-outside-transition`: a current claim anchored to neither endpoint is stale.
- `change-set-endpoint-mismatch`: a baseline claim is indeterminate because the supplied change set is not bound to the evaluated repository transition.
- `change-set-transition-inconsistent`: a baseline claim is indeterminate because the supplied complete manifest contradicts the repository transition shape.
- `path-dependency-changed`: a baseline claim is invalidated because a declared changed path matches a dependency.
- `carried-forward`: a baseline claim remains current because no verified matching changed path invalidates it.

Claim-result statuses are `current`, `stale`, `invalidated`, or `indeterminate`. Declared-stale claims remain stale first. Current claims already anchored to the repository result remain current independently, including when endpoints or transition shape are inconsistent. Claims anchored to neither repository endpoint remain stale.

A baseline claim can be carried forward or invalidated only when both change-set endpoints match the repository endpoints and the complete-manifest transition shape is consistent. Endpoint or shape failure instead makes that baseline claim indeterminate; it can no longer be justified as current or invalidated from the supplied transition. Other authorization, scope, action, or evidence violations do not suppress otherwise valid invalidation when the transition representation is coherent.

Claim invalidation is a consequence, not an authorization violation. An otherwise authorized transition can be accepted while invalidating a prior audit, documentation, translation, or release claim.

## Evaluation output

Valid input produces a versioned result containing:

- `transition` with evaluated baseline and result snapshots;
- `authorization` with its ID, `baselineSnapshot`, and `baselineStatus` of `match` or `mismatch`;
- deterministically sorted changes, evidence results, claim results, and violations;
- `decision` of `accept` only when no violations exist, otherwise `reject`.

The result has no ambiguous top-level `snapshot` field.

## Concrete paths and typed selectors

Changed paths are concrete repository-relative POSIX strings. In a concrete path, every character other than `/` is literal, so `templates/file?.txt` and `templates/file*.txt` name those exact files. Literal `*` and `?` never turn a changed path into a pattern.

Authorization and claim dependencies use selectors. A selector is an object with exactly `kind` and `value`:

```json
{"kind": "path", "value": "templates/{{?table}}*.mjs"}
```

`kind: "path"` uses the concrete-path grammar and matches only when `value` is exactly equal to the changed path. Its `*` and `?` characters are literal.

```json
{"kind": "glob", "value": "templates/file?.mjs"}
```

`kind: "glob"` uses the glob grammar:

- Literal characters match themselves.
- `/` separates path segments.
- `*` matches zero or more characters inside one segment.
- `?` matches exactly one character inside one segment.
- A segment exactly equal to `**` matches zero or more complete segments.

Both grammars reject empty values, absolute or drive paths, trailing or repeated separators, backslashes, control characters, and `.` or `..` segments. Glob values additionally reject bracket, brace, parenthesis, and partial-`**` constructs. There is no escaping, brace expansion, character-class syntax, extglob syntax, platform-dependent normalization, or filesystem resolution. Use `kind: "path"`, not escaping, when a filename contains literal wildcard characters.

Selector arrays may be empty. Each exact `kind` plus `value` pair may occur only once in an array; the same value may validly appear once as a `path` selector and once as a `glob` selector because their meanings differ. Legacy `allowedPaths`, `deniedPaths`, and `pathDependencies` fields and string selector entries are rejected.

## CLI

Run the sanitized generic audit-fix example from this directory:

```bash
node src/cli.mjs \
  --repository-state examples/audit-fix/repository-state.json \
  --authorization examples/audit-fix/authorization.json \
  --change-set examples/audit-fix/change-set.json \
  --claims examples/audit-fix/claims.json
```

The CLI writes only JSON to stdout. Exit status `0` means `accept`, `1` means a valid evaluation produced `reject`, and `2` means the input or invocation was invalid.

It reads four named files. It does not run commands, invoke a repository provider, mutate state, create authorization, approve work, or write its result to disk. File errors do not echo local paths into JSON.

Run tests with `npm test`.

## Determinism and trust boundary

For version 1, the evaluator sorts every set-like result with locale-independent comparison, recursively sorts output object keys, and includes no time, randomness, process state, environment facts, or absolute local paths. Identical semantic inputs produce byte-identical CLI JSON even when set-like arrays arrive reordered.

The kernel trusts its caller to supply accurate transition endpoints, authentic authorization, a complete change inventory, honest evidence, and relevant claims. It validates structure and relationships. It does not authenticate an owner, sign records, inspect a working tree, hash files, discover omissions, or attest to execution. Deterministic output does not make untrusted declarations true.

Read-only repository adapters and evidence/provenance producers belong outside the kernel. The neighboring [composition package](../../runtime/composition/) demonstrates thin adapter-to-kernel wiring and offline replay without changing kernel semantics. See the [product architecture](../../../product/architecture.md) for the intended boundary.

## Guarantees and non-goals

Within validated version 1 input, the kernel guarantees deterministic transition-bound scope, action, evidence, authorization-baseline, and claim-dependency evaluation. It reports all detected conditions rather than stopping at the first violation.

Version 1 does not grant approval; execute fixes, tests, or arbitrary commands; inspect repository state; issue authorization; approve its own work; model renames, symlinks, submodules, content hashes, signatures, or dependency graphs beyond typed path selectors; replace independent source and behavior review; or make audit, release, documentation, or translation lifecycle decisions.

## Relationship to workflow specifications

Workflow specifications are consumers and authorities, not kernel dependencies. The [audit specification](../../../specifications/audit/) is the first tool-independent lifecycle consumer: it defines owner approval, separate fix sessions, main-audit revalidation, and commit checkpoints. A fix session can return transition and evidence declarations, and an independent audit session can reproduce the kernel result as one input to revalidation.

A kernel `accept` means only that supplied version-1 records satisfy this machine-readable contract. It is not finding closure, fix acceptance, owner approval, a commit checkpoint, or a release decision.

See [`examples/audit-fix/`](examples/audit-fix/) for a sanitized vertical slice.
