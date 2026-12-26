# Git Evidence Runner

This Node.js 22 package executes an externally supplied, hash-pinned evidence plan against a stable Git working-tree candidate. It has declared workspace dependencies on the Git adapter and kernel and emits a separate deterministic evidence-run artifact whose kernel evidence records can be verified and extracted offline.

The package is an unpublished private prototype. It is not a command sandbox, authorization issuer, workflow approver, signature system, or publication-readiness claim. No standalone-distribution decision is declared.

## Public API

[`src/index.mjs`](src/index.mjs) exports:

- `runGitEvidence({repositoryPath, baselineRevision, plan})`
- synchronous `verifyEvidenceRunArtifact(artifact)`
- synchronous `evidenceRecordsFromArtifact(artifact)`
- `EvidenceRunnerError`

The request is exact: unknown or missing fields reject. `repositoryPath` and `baselineRevision` are process-local inputs and never enter portable output or errors. Version 1 requires a canonical absolute normal-directory repository path and runs only on Linux and Darwin, the POSIX process-group platforms covered by this contract. The caller must supply the checkout root; check working directories are resolved from that exact root.

There is deliberately no `AbortSignal` API in version 1. During an active check, process `SIGINT` or `SIGTERM` is treated as an interruption: the owned process group is cleaned and the run fails without an artifact. Repeated or mixed interruption signals received while that cleanup is active cannot bypass it; the first failure classification remains authoritative. A later cancellation contract needs an explicit concurrency and ownership design rather than an unsafe optional field.

## Evidence plan version 1

```json
{
  "version": "1",
  "id": "plan:authorized-checks",
  "authorizationId": "owner:authorization:123",
  "baselineSnapshot": "git-tree:sha1:1111111111111111111111111111111111111111",
  "checks": [
    {
      "id": "behavioral-tests",
      "executable": {
        "path": "/canonical/absolute/path/to/node",
        "sha256": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      },
      "arguments": ["tests/behavior.test.mjs"],
      "workingDirectory": ".",
      "environment": {"LANG": "C", "LC_ALL": "C"},
      "timeoutMilliseconds": 30000,
      "maxOutputBytes": 8388608
    }
  ]
}
```

All records and nested records have exact fields. IDs use the portable kernel ID syntax. The baseline is an opaque portable snapshot ID. Check order is meaningful and is never sorted.

Each executable path must be absolute and canonical. At execution time it must be a regular, non-symlink, executable file no larger than 256 MiB, and its SHA-256 digest must equal the plan before and after the check. Parent-path symlink aliases make the path noncanonical and reject.

Arguments are passed as exact `spawn` argv entries with `shell: false`; metacharacters have no special meaning. A check can have at most 256 arguments, each no longer than 4,096 code units. Control characters reject. The plan has at most 64 checks and duplicate check IDs reject.

`workingDirectory: "."` means the supplied repository root. Other values are portable repository-relative POSIX directory paths. Every component must already be a real directory, remain inside the repository root, contain no symlink, and resolve canonically. No directory is created.

The environment map is exact, not an overlay. It supports at most 128 valid portable environment names. Values are strings of at most 8,192 code units without control characters. The runner inherits nothing: no host `PATH`, proxy, credential, `GIT_*`, Node, Docker, home, locale, or secret value reaches a check unless the plan explicitly supplies that exact entry. Because the executable is absolute, `PATH` is not required.

Timeout is an integer from 1 through 300,000 milliseconds. `maxOutputBytes` is an integer from zero through 64 MiB and bounds stdout and stderr combined. Stdin is closed immediately.

The complete validated plan and every complete check are represented in portable output only by SHA-256 digests. Raw executable paths, arguments, working directories, and environment values are excluded.

## Repository binding

The runner captures the candidate with the accepted working-tree Git adapter and requires its immutable baseline snapshot to equal the plan baseline before launching any check.

Immediately before and after every check it recaptures the candidate. Both repository-state endpoints and the complete public change manifest must equal the initial candidate. Path order is compared canonically. A tracked or included untracked mutation is a runner failure and produces no evidence artifact or partial records.

The adapter intentionally excludes ignored files. A check may write ignored output without changing candidate identity, subject to the workflow's separate policy. Ignored output is neither captured, attested, nor placed in the artifact. The runner never cleans or restores check output.

Capture failure, baseline mismatch, executable failure, repository instability, or post-check mismatch is a runner failure, not a failed check.

## Execution and cleanup

Checks run sequentially. Each check receives an exact absolute executable and argv, `shell: false`, closed stdin, the validated canonical cwd, and only the declared environment. Stdout and stderr are streamed through byte counters and SHA-256 hashers; raw contents are never retained in the artifact.

Exit zero becomes kernel evidence result `pass`. An ordinary nonzero exit becomes `fail`, is recorded with the exit code, and does not stop later checks. The following are runner failures and manufacture no artifact:

- launch or stream failure;
- timeout or combined-output overflow;
- signal termination or runner interruption;
- executable invalidity or digest change;
- repository capture, baseline, or stability failure; and
- cleanup failure.

On supported POSIX platforms every check starts as a detached process-group leader. On every outcome, including success and ordinary nonzero exit, the runner sends `SIGTERM` to an extant owned group, waits a bounded grace period, sends `SIGKILL` if necessary, and requires group disappearance. It never signals unrelated positive PIDs or process groups it did not create.

This reliably cleans the direct process and ordinary descendants that retain the inherited group. It is not a security sandbox: hostile code can attempt platform-specific escape, such as deliberately creating a new session, and process groups do not impose memory, CPU, filesystem, or network isolation. Such checks require an external container or operating-system sandbox. Windows and POSIX platforms other than Linux and Darwin are explicitly unsupported in version 1 pending platform-specific validation.

## Artifact contract

Success, including one or more ordinary failed checks, returns this top-level concept:

```json
{
  "version": "1",
  "format": "proof-carrying-workflows.git-evidence-run",
  "plan": {
    "version": "1",
    "id": "plan:authorized-checks",
    "authorizationId": "owner:authorization:123",
    "baselineSnapshot": "git-tree:sha1:1111111111111111111111111111111111111111",
    "checkIds": ["behavioral-tests"],
    "fullPlanDigest": "sha256:..."
  },
  "candidate": {"repositoryState": {"version": "1", "baselineSnapshot": "...", "resultSnapshot": "..."}},
  "evidenceRecords": [
    {"id": "behavioral-tests", "result": "pass", "resultSnapshot": "..."}
  ],
  "checks": [
    {
      "id": "behavioral-tests",
      "checkDigest": "sha256:...",
      "classification": "pass",
      "exitCode": 0,
      "stdout": {"byteCount": 0, "digest": "sha256:..."},
      "stderr": {"byteCount": 0, "digest": "sha256:..."},
      "beforeResultSnapshot": "...",
      "afterResultSnapshot": "...",
      "executableDigest": "sha256:...",
      "cleanupConfirmed": true
    }
  ],
  "integrity": {
    "algorithm": "sha256",
    "digest": "sha256:...",
    "preimageFormat": "proof-carrying-workflows.git-evidence-run-content"
  }
}
```

Evidence records are canonical kernel records sorted by ID. Sanitized check provenance retains plan order. It contains classifications, ordinary exit codes, bounded output counts and digests, equal pre/post result snapshots, executable digest, and cleanup confirmation. It excludes raw command material, repository location, caller revision, output contents, timestamps, durations, PIDs, host/user identity, environment, and randomness.

Integrity is SHA-256 over stable serialized artifact content without `integrity`. It detects accidental corruption and non-self-consistent tampering. It is unkeyed and does not authenticate the plan, producer, repository, execution, or owner.

## Offline verification and extraction

`verifyEvidenceRunArtifact` is synchronous and its import graph has no repository adapter, filesystem, child-process, or network module. It strictly verifies:

- exact structure, version, format, and unkeyed integrity;
- unique ordered plan IDs and one-to-one ordered check mapping;
- candidate baseline agreement with the plan summary;
- check classification and ordinary exit-code consistency;
- output counts/digests, executable digest, snapshot equality, and cleanup confirmation; and
- sorted one-to-one kernel evidence mapping at the candidate result snapshot.

Successful verification reports artifact digest, plan ID, authorization ID, validity, and version. `evidenceRecordsFromArtifact` first performs the same verification, then returns detached evidence records suitable for a separate composition request.

The verifier cannot recompute `fullPlanDigest` or `checkDigest` because raw plan contents are intentionally absent. It cannot prove that execution occurred. Anyone who can replace all mutually consistent fields can recompute the unkeyed integrity digest. Separate packages provide [linkage to evaluation artifacts](../linked-proof/) and [runner attestations](../authenticated-provenance/). Neither independently proves execution.

## CLIs

Run:

```bash
node src/run-cli.mjs \
  --repository /canonical/local/repository \
  --baseline HEAD \
  --plan evidence-plan.json
```

Exit `0` returns a valid evidence artifact, including when a check ordinarily fails. Exit `2` reports invalid input or a runner failure. There is no exit `1` because check failure is evidence, not runner failure.

Verify offline:

```bash
node src/verify-cli.mjs --artifact evidence-run.json
```

Exit `0` means the artifact is internally valid; exit `2` means read, integrity, shape, or consistency failure. Both CLIs write canonical JSON only to stdout, leave stderr empty, redact local and command data from errors, and never persist output themselves.

## Tests and current limits

Run `npm test`. Tests use isolated local repositories, no network or installed dependency, and cover execution, mutation detection, strict validation, privacy, determinism, tampering, CLI behavior, and full ordinary process-group cleanup.

Version 1 does not authenticate plans, prove owner authority, capture artifacts beyond output digests, impose memory/PID/network/filesystem isolation, support Windows, expose `AbortSignal`, stop a deliberately escaped process session, link itself into the separate evaluation artifact, approve work, or update workflow lifecycle state.
