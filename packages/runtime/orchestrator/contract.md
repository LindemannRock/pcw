# Orchestrator Contract

## Command surface

The private version-1 prototype exposes exactly these commands:

```text
pcw profile validate --profile <file> [--json]
pcw target snapshot --target <git-worktree> [--json]
pcw target compare --target <git-worktree-root> --expected <snapshot> [--json]
pcw run start --profile <file> --workflow <id> --target <git-worktree> --authority <file> --store <outside-target-path> [--json]
pcw run begin --store <path> --run <id> --implementer <declared-id> [--json]
pcw run submit --store <path> --run <id> --implementer <same-id> --result <artifact-file> [--json]
pcw run validate --store <path> --run <id> --validator <different-id> --decision valid|invalid --report <artifact-file> [--json]
pcw run interrupt --store <path> --run <id> --actor <declared-id> --reason <single-line-text> [--json]
pcw run show --store <path> --run <id> [--json]
pcw run verify --store <path> --run <id> [--json]
```

File and directory arguments may be relative at the CLI boundary and are resolved locally. They never enter portable records. Library filesystem APIs require explicit paths. The store path must be a real directory or a new direct child of a real directory; it may not overlap the target worktree in either direction. Inputs and store entries must be regular, non-symlink files. Caller-supplied files are bounded to 8 MiB. A reason is a trimmed, control-character-free line of at most 500 Unicode code points. Unknown commands, flags, fields, versions, and transitions fail closed.

Success exits zero. A completed target comparison with a different snapshot exits 1 (`ok: true`, `result.matches: false`). Invocation and input contract errors exit 2, transition/concurrency conflicts exit 3, and stored-proof verification failures exit 4. Human errors write one non-sensitive code to stderr. With `--json`, stdout contains only canonical JSON and stderr remains empty. Output never prints local paths or artifact contents.

`target compare` takes an explicitly selected Git root and a retained Git tree or worktree snapshot ID. It returns the same observation as snapshot plus `expected` and `matches`. It does not identify repositories, check ignored untracked data or certify freshness of a claim. The filesystem is not locked. The change count is against HEAD, not the supplied ID.

`target snapshot` is read-only acquisition for external authority preparation. It returns the exact working-tree result snapshot, committed baseline snapshot, and change count through the accepted Git adapter. It does not issue, approve, authenticate, persist, or expand authority.

## Lifecycle

```text
externally-authorized -> in-progress -> awaiting-validation -> validated
                                              `-----------> validation-rejected

externally-authorized | in-progress | awaiting-validation -> interrupted
```

Interruption is terminal in version 1. Continuing requires a new external authority envelope and therefore a new run. Submit stores and binds an implementer's artifact but does not inspect, evaluate, or approve it. Validate stores a separately supplied report and decision, binds both to the submitted artifact digest, and requires a different declared actor identifier. A coordinator or authority actor may be that validator. Actor identifiers are declarations only: PCW does not authenticate a person, agent, organization, or key.

Technical state `validated` means only that the declared validator supplied `valid` and a report for the stored result. It is not owner approval, audit closure, documentation or localization currentness, release readiness, publication permission, or proof that either actor declaration is truthful.

## Profile version 1

A profile is canonical JSON with exactly `format`, `version`, `id`, `displayName`, and a non-empty `workflows` array. Each workflow has exactly `id` and `displayName`. Profiles declare available integration names only. They contain no module paths, executable code, shell strings, commands, secrets, local paths, lifecycle transitions, approval rules, or authority semantics. Profile digests are SHA-256 over canonical UTF-8 JSON. The sanitized example is in `examples/generic-profile.json`.

Craft-specific record mappings, DDEV evidence plans, audit phases, documentation/localization/release policies, and Base-plugin dependencies belong to the later Craft profile milestone, not this package.

## External authority envelope

The strict authority JSON has exactly:

- `format`: `proof-carrying-workflows.run-authority`
- `version`: `1`
- `id`: a portable external authority identifier
- `profileId` and `profileDigest`
- `workflowId`
- `baselineSnapshot`: the exact current working-tree content snapshot
- `domainAuthorityDigest`: an opaque SHA-256 commitment to the immutable domain authorization retained outside this package

`run start` validates the profile/workflow bindings, captures the target with the accepted Git working-tree adapter, and requires the authority baseline to equal the capture's result snapshot before creating a run. The stored capture is canonical output produced locally by that adapter and is bound by content digest; offline orchestration verification checks its required binding fields but does not replay the complete Git adapter structural contract or reacquire the repository. The authority envelope is supplied, selected, and authenticated externally. PCW neither issues authority nor proves the external domain payload exists or was approved.

The run ID is deterministically derived from the complete initial authorized-event payload, which commits to the canonical profile, authority, baseline capture, and workflow through their object digests. The verifier recomputes this binding, so an initial chain cannot be relabeled without rebuilding the whole unkeyed history. One exact authorized payload therefore starts at most one run in a store. A distinct historical run requires a distinct externally supplied authority envelope, even when repository content is unchanged. Repository snapshot identity and run/event identity remain separate.

## Store and offline verification

The explicit store contains content-addressed objects and one canonical, hash-linked immutable event file per transition. Initialization classifies the requested root before writing: a new or existing empty root may receive the four fixed layout directories, while an existing complete store is fully checked before reuse. Extra entries, partial layout, symlinks, unsafe objects or runs, invalid histories, and unreferenced objects reject before mutation. If creation of a new/empty layout fails partway, the initializer removes only directories and the new root created by that operation when they remain safely empty; it never removes pre-existing entries. Writes use same-filesystem temporary files and an atomic hard-link publication step. Per-run exclusive locks serialize concurrent transitions. Portable objects and events contain no timestamps, automatically acquired usernames, environment data, raw contents, or absolute target, store, or input paths. Declared actor identifiers are intentionally retained. Result and validation-report bytes are stored separately by SHA-256 digest and size.

`run verify` needs only the store filesystem. The CLI loads a separate inspection path for `show` and `verify`, so those commands do not load the Git adapter, writable store implementation, or lifecycle acquisition graph. Inspection requires the complete existing store layout and rejects missing directories, symlinked layout entries, active writer locks, and incomplete temporary writes without creating, repairing, locking, or cleaning anything. Successful and failed `show` and `verify` calls are read-only. The pure verification library imports no filesystem, Git adapter, repository, child-process, or network module. Verification checks canonical encoding, filenames and event hashes, sequence and previous-event links, lifecycle transitions, actor separation, object presence/content/size, profile and authority contracts, and initial authority/profile/workflow/baseline bindings. `show` uses the same verification before reporting a state.

This is an unkeyed local integrity design. It detects modified canonical records, missing or mismatched referenced objects, interior sequence gaps, forks, and truncated event bytes. Without an externally retained head digest it cannot distinguish removal of a complete valid event tail from the earlier valid lifecycle state. It also does not provide append-only storage against a malicious store owner who can replace and rehash an entire internally consistent history. Authentic historical continuity requires an externally retained head digest or a future authenticated run attestation. The existing evidence-runner signature does not automatically authenticate these orchestration events.
