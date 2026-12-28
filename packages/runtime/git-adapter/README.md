# Git Repository Adapter

This package is a read-only Git adapter for Proof-Carrying Workflows. It has separate capture modes for immutable committed revisions and for the final filesystem working tree relative to an immutable baseline. The [standalone CLI](../../product/cli/README.md) bundles this private workspace package. The examples here are for contributors using the adapter directly from the repository.

The package requires Node.js 22 or newer and Git 2.29 or newer. It uses ESM and depends only on the workspace kernel plus Node.js and Git. Core capture is local-only and performs no fetch, network request, telemetry, checkout, archive, content filtering, authorization, evidence execution, or workflow decision.

## Library contract

The public library exports `captureGitTransition(options)`, `captureGitWorktreeTransition(options)`, `captureGitWorktreeRoot(repositoryPath)`, and `GitAdapterError` from [`src/index.mjs`](src/index.mjs). Committed-revision capture accepts exactly:

```js
const committedOptions = {
  repositoryPath: '/process/local/repository',
  baselineRevision: 'main~1',
  resultRevision: 'main'
};
```

Working-tree capture is a distinct API and accepts exactly:

```js
const worktreeOptions = {
  repositoryPath: '/process/local/repository',
  baselineRevision: 'main'
};
```

`repositoryPath` is process-local input and is never included in portable output or errors. Each revision must be a non-empty, control-free string no longer than 1,024 code units. The adapter passes the revision after Git's `--end-of-options` marker and appends `^{commit}`, so option-like values cannot become Git options and the selected object must peel to a commit. Other Git revision expressions are accepted only to the extent that this bounded expression and the installed Git version accept them.

The root-only helper used by `pcw target compare` requires the selected directory to resolve to the Git worktree root, captures against HEAD and checks that HEAD still resolves to the same commit after scanning. It does not lock the checkout.

Each caller revision is resolved exactly once to a commit object ID. The adapter then resolves each validated commit object ID to its tree object ID. Ref movement after those resolutions cannot alter the object IDs used by the remaining capture. Objects must remain locally available for the duration of capture; the adapter never fetches missing objects.

Success returns this version-1 envelope:

```json
{
  "captureMode": "committed-revisions",
  "changeSet": {
    "baselineSnapshot": "git-tree:sha1:1111111111111111111111111111111111111111",
    "changes": [
      {"action": "modify", "path": "src/example.mjs"}
    ],
    "evidence": [],
    "resultSnapshot": "git-tree:sha1:2222222222222222222222222222222222222222",
    "version": "1"
  },
  "provenance": {
    "baseline": {
      "commitObjectId": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "treeObjectId": "1111111111111111111111111111111111111111"
    },
    "objectFormat": "sha1",
    "provider": "git",
    "result": {
      "commitObjectId": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      "treeObjectId": "2222222222222222222222222222222222222222"
    },
    "version": "1"
  },
  "provider": "git",
  "repositoryState": {
    "baselineSnapshot": "git-tree:sha1:1111111111111111111111111111111111111111",
    "resultSnapshot": "git-tree:sha1:2222222222222222222222222222222222222222",
    "version": "1"
  },
  "version": "1"
}
```

`repositoryState` and `changeSet` are directly compatible with the kernel's version-1 input contracts. Evidence is always empty because this adapter does not execute or claim evidence. `provenance` is an outer adapter record and is not a kernel version-1 object.

The library returns recursively canonicalized object keys. The CLI uses the kernel's stable JSON serializer through the declared `@lindemannrock/pcw-kernel` dependency. Consumers import this adapter through `@lindemannrock/pcw-git-adapter`; private implementation modules are not exported.

Working-tree success uses the same envelope and kernel-compatible inner records with `captureMode: "working-tree"`. Its provenance has the immutable baseline commit/tree plus a result capture-policy record and detailed changed entries. It does not pretend the mutable filesystem has a commit or Git tree object ID.

## Content identity and provenance

A repository snapshot identifies content, not an event or commit. Snapshot identifiers have the exact form:

```text
git-tree:<objectFormat>:<treeObjectId>
```

The supported object formats are `sha1` with 40 lowercase hexadecimal digits and `sha256` with 64. Commit object IDs are retained only in endpoint provenance. Consequently:

- two names for the same commit produce the same snapshot;
- two distinct commits with the same tree, including an empty commit, produce equal snapshots and an empty manifest;
- distinct accepted trees produce distinct snapshots and a nonempty complete manifest;
- provenance can distinguish commits without changing content-state identity.

## Change normalization

The adapter validates both immutable trees, then asks Git for a recursive raw tree-to-tree diff with rename and copy detection disabled. Only ordinary files are supported. Output changes use repository-relative POSIX concrete paths and the kernel actions `add`, `modify`, and `delete`, sorted by path and then action with locale-independent comparison. Valid UTF-8 filenames containing literal `*` or `?` are accepted and emitted unchanged. The adapter never interprets path text as a pattern; pattern meaning exists only in typed `glob` selectors supplied to the kernel above this adapter layer.

A rename or copy is represented by its content effects: delete plus add for a rename, and add for a copy. Ordinary content changes and executable-bit changes are `modify`. Working-tree and index state are outside committed-revision capture, so dirty tracked files, staged changes, and untracked files neither affect nor enter the envelope.

Normal and bare repositories are supported. The repository path can point at either form; capture uses commit and tree objects and does not require a checkout.

The adapter rejects the entire capture rather than emitting a partial manifest when either endpoint contains:

- a symbolic-link entry;
- a submodule or gitlink entry;
- a file/directory or other entry-type change;
- an unsupported tree entry mode or type;
- a duplicate tree or changed path;
- a path that is not valid UTF-8;
- a path rejected by the kernel's portable concrete-path contract;
- an unmerged, unknown, scored, malformed, or otherwise unsupported raw change status.

Committed trees cannot normally contain an index-style unmerged entry. The raw-status parser still rejects `U` explicitly and rejects every status outside unscored `A`, `M`, and `D`, so a future or malformed Git response cannot silently broaden the contract.

## Working-tree capture

`captureGitWorktreeTransition` resolves the baseline revision once to an immutable commit and tree, validates the complete baseline tree, and then scans the checkout twice. The baseline identity remains:

```text
git-tree:<objectFormat>:<treeObjectId>
```

The final inclusion policy identifier is:

```text
git-worktree-v1:tracked-plus-untracked-nonignored-regular-files
```

The included final state consists of regular files currently represented by the index and all untracked, non-ignored regular files reported by `git ls-files --others --exclude-standard`. Missing tracked files are deletions. Ignored files and empty directories are excluded. Staged and unstaged distinctions are intentionally discarded: capture hashes the final filesystem bytes and observes the portable final mode, so a staged file subsequently modified in the working tree is represented only by its final bytes. A rename is naturally a delete plus add.

For repositories where Git observes executable bits (`core.filemode=true`), every included final file is `100755` when the final filesystem executable bits are present and otherwise `100644`. Where Git does not observe executable bits, an existing baseline path retains its baseline portable mode and a new final path uses `100644`. This rule is identical whether the final path is tracked, staged as an add, or untracked, so index classification and index-only chmod layout cannot alter identity.

Working-tree capture rejects unmerged index entries; assume-unchanged entries; skip-worktree or sparse entries; baseline or result symlinks; gitlinks/submodules; non-regular included entries; file/directory type changes; non-UTF-8, duplicate, or nonportable paths; and unstable or unsafe reads. Rename/copy detection is not used. These restrictions ensure the manifest cannot silently omit state hidden by index flags or represent a provider type the version-1 contract does not support.

### Working-tree result identity

A clean final state reuses the baseline snapshot and has an empty manifest. A dirty final state has this form:

```text
git-worktree:sha256:<64 lowercase hexadecimal digits>
```

The digest is SHA-256 over the UTF-8 bytes returned by the kernel stable serializer for this exact canonical version-1 preimage (including its final newline):

```json
{
  "baselineSnapshot": "git-tree:sha1:<tree-object-id>",
  "entries": [
    {
      "action": "modify",
      "contentDigest": "sha256:<final-file-content-digest>",
      "mode": "100644",
      "path": "src/example.mjs"
    },
    {
      "action": "delete",
      "path": "src/removed.mjs"
    }
  ],
  "format": "proof-carrying-workflows.git-worktree-result",
  "inclusionPolicy": "git-worktree-v1:tracked-plus-untracked-nonignored-regular-files",
  "version": "1"
}
```

Entries are sorted by portable path and then action. Adds and modifies contain the portable final mode and SHA-256 content digest; deletes contain no fabricated result digest. The preimage excludes the repository path, baseline ref spelling, commit ID, timestamps, Git version, environment, scan order, and staging layout. The commit ID remains provenance only.

### Stability and bounds

Each pass independently enumerates the index and untracked state, checks index flags, validates filesystem paths and entry types, and streams every included final regular file through SHA-256 plus the repository-format Git blob hash. Before and after each read, the adapter validates stable regular-file metadata and does not follow a final symlink. The two canonical detailed manifests and hashed-byte counts must be identical or capture rejects with `adapter.worktree-unstable`; it never returns a mixed pass.

Each pass allows at most 1 GiB of included final file bytes to be hashed, and the final manifest allows at most 100,000 changed entries. These produce `adapter.worktree-byte-limit` and `adapter.worktree-entry-limit`. Each Git process retains the separate 15-second and 16-MiB output bounds.

The checkout is not locked. Two-pass capture detects observed instability and closes common race windows, but it cannot prove quiescence against an actively hostile filesystem able to change and restore state outside observations. Callers requiring that stronger property must provide external isolation before capture.

## Git capability boundary

Every Git invocation uses `execFile` without a shell, a fixed executable, and package-selected commands. Committed-revision capture uses only `rev-parse`, `ls-tree`, and `diff-tree`. Working-tree capture uses `rev-parse`, `ls-tree`, `config`, `ls-files`, and `check-ignore`; it does not invoke `diff-tree` or a working-tree diff. Neither mode invokes checkout, archive, `show`, or a command that applies content filters or repository hooks.

The adapter:

- removes inherited `GIT_*` variables case-insensitively before setting its own controls;
- disables lazy fetching from partial-clone promisor remotes and allows no transport protocol;
- disables replacement objects, optional locks, external diffs, hooks, pagers, and prompts;
- ignores global and system Git configuration using the platform's null device;
- fixes locale to `C`;
- bounds each Git process to 15 seconds and 16 MiB of output;
- discards Git stderr from portable failures;
- never interprets caller input as a shell fragment or Git option.

Repository-local configuration remains available where Git needs it to understand the repository, including its object format and extensions. The selected plumbing commands and explicit flags prevent repository configuration from enabling rename detection, external diffs, content filters, hooks, paging, prompts, or optional locks.

## CLIs

Run from this package or supply the script path directly:

```bash
node src/cli.mjs \
  --repository /process/local/repository \
  --baseline main~1 \
  --result main
```

The CLI requires each named option exactly once. Missing, duplicate, and unknown options are invalid. It writes JSON only to stdout and never writes diagnostics to stderr:

- exit `0`: successful capture envelope;
- exit `2`: invalid invocation or capture failure envelope.

Failure output is deterministic and contains only version, error code, and generic message. It does not echo the repository path, supplied revisions, Git stderr, commands, environment values, timestamps, locale facts, or random identifiers.

Working-tree capture has a separate CLI so committed semantics cannot be overloaded:

```bash
node src/worktree-cli.mjs \
  --repository /process/local/repository \
  --baseline main
```

It requires exactly those two options and uses the same JSON-only exit `0`/`2` and redaction contract.

## Errors and determinism

`GitAdapterError` exposes stable `code` and `message` properties plus `toJSON()`. Codes distinguish invalid caller arguments, repository or revision failure, object-format and object-ID failure, process timeout/output limits, path encoding/contract failure, unsupported entries/types/statuses, duplicates, and inconsistent transitions. Errors do not carry Git stderr or caller values. Unexpected internal failures collapse to `adapter.git-failed`.

For a stable local object database and the same resolved commits, committed-capture semantic output is deterministic. For the same baseline and stable included final bytes, modes, and path manifest, working-tree output is deterministic regardless of staging layout, ref spelling, environment, scan order, or time. Set-like changes and object keys have explicit ordering. Output contains no randomness, absolute repository path, caller ref spelling, environment facts, or Git diagnostics.

## Relationship to the kernel

The adapter establishes provider facts that the pure kernel deliberately cannot discover: immutable content endpoints and the complete supported change manifest between them. The kernel still validates and evaluates the returned `repositoryState` and `changeSet` alongside independently supplied authorization, evidence, and claims. Adapter paths remain concrete strings; authorization and claim dependencies distinguish exact `path` selectors from `glob` selectors explicitly.

The adapter does not create or evaluate authorization, run evidence, create claims, accept work, close findings, approve releases, or attest that a workflow is complete. It does not fetch, checkout, write the index, stash, reset, clean, apply changes, create commits, or perform cleanup. A successful capture means only that the selected local state fits the bounded capture-mode contract. The neighboring [composition package](../composition/) consumes this envelope without expanding those capabilities and can later verify the recorded envelope offline.

## Tests

Run:

```bash
npm test
```

Tests create isolated temporary normal and bare repositories, use command-scoped fixture identity, require no network or global Git configuration, and remove every fixture in `finally` cleanup.

## Threats and non-goals

Version 1 does not acquire missing objects, execute evidence, hash external artifacts, sign output, authenticate a repository or owner, retain caller ref names, support symlinks or submodules, model renames as a first-class action, lock a checkout, defeat an actively hostile filesystem, perform authorization or policy decisions, modify repository state, or provide a publication-ready standalone package.
