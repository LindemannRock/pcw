# Containerized Audit Evidence Vertical

This package is a disposable end-to-end reference scenario for the current Proof-Carrying Workflows prototype. It integrates the audit authority boundary, working-tree Git capture, the accepted evidence runner, kernel evaluation, two separate artifact formats, and offline verification.

It is validation infrastructure, not an audit engine, policy package, command sandbox, production-readiness certificate, or workflow closure authority.

## Workflow and authority boundary

Every scenario creates a fresh deterministic Git repository on container tmpfs. The fixture contains a real source defect, a weak baseline test, an unrelated owner-controlled file, an ignored file, and a canonical audit lifecycle record with one owner-approved open finding.

The main role writes a read-only serialized work order before the implementation process starts and retains its original digest in coordinator memory. After implementation returns, the coordinator independently re-reads the work order and requires both its current digest and the handoff-reported digest to equal that original before validation can start. Validation receives the coordinator-owned expected digest through a separate process argument and repeats the same three-way check. The work order contains:

- the immutable baseline snapshot;
- exact typed allowed and denied path selectors and allowed actions;
- required evidence IDs and a baseline audit-area claim;
- the authorization ID and an ordered version-1 evidence plan;
- the canonical absolute Node executable path and SHA-256 digest;
- exact argv, working directory, environment, timeout, and output bound; and
- an explicit statement that the implementation role cannot close the finding.

The implementation and validation roles run in separate Node processes and communicate through serialized records. The implementation process verifies the work-order digest, changes only its fixture, and returns `findingClosed: false` and `selfAccepted: false`. It cannot issue or change the plan, evaluate its own result, or edit the audit lifecycle record.

Validation calls `runGitEvidence`, independently calls `verifyEvidenceRunArtifact`, then calls `evidenceRecordsFromArtifact`. It persists the evidence-run artifact separately and feeds only the verified extracted records into `composeGitEvaluation`. It independently verifies the evaluation artifact and checks exact evidence-record and snapshot correspondence.

A kernel `accept` produces only `eligibleForMainAuditRevalidation: true`. Every scenario keeps `findingClosed: false`. Only the main audit can inspect the actual correction and decide whether the audit lifecycle may advance.

## Scenarios

1. `authorized-fix`: the runner records a passing check against the stable candidate; evaluation accepts, invalidates the baseline audit claim, and makes the result eligible only for main-audit revalidation.
2. `failed-evidence`: the check launches normally and exits nonzero; the valid runner artifact contains a `fail` record, evaluation reports `evidence.failed`, and eligibility is false.
3. `out-of-scope-change`: the runner records a passing check, but complete capture includes `protected/owner.txt`; evaluation reports the exact `change.path-outside-authorization` violation and eligibility is false.
4. `stale-evidence`: the runner returns a valid passing artifact, then the harness intentionally mutates included source; evaluation reports `evidence.stale` and eligibility is false.

After each validation, the synthetic repository is deleted. A separate process then verifies both persisted artifacts against their expected digests, extracts the runner records again, and proves they equal the evaluation input records. It reports whether their result snapshots match; only the intentionally stale scenario differs.

The infrastructure-failure observation uses a regular executable whose authorized hash is correct but whose interpreter does not exist. The real runner returns structured `evidence.check-launch-failed` with no artifact or check record. That is distinct from an ordinary nonzero check, which produces a valid artifact and `fail` evidence.

## Artifact pairing boundary

Version 1 artifacts are paired by this orchestrator through independently verified digests, exact extracted-record equality, authorization ID, and result-snapshot correspondence. Neither artifact embeds the digest of the other. The pairing is not cryptographic, signed, or authenticated; a party able to replace all self-consistent unkeyed records can recompute them.

## Container and process containment

The host runner resolves an already-local image reference to its immutable ID. It never pulls, builds, installs, or contacts a registry. The locally validated image is `node:24-bookworm`, ID `sha256:2ff56a1e437102232fc4f3923138b9513f0d2e36bc0e57f39c3054a86c884e27`, with Node 24.19.0 and Git 2.39.5.

The validated host is arm64 and the image is `linux/amd64`. The fixed `--platform linux/amd64` selection uses Docker architecture emulation. This is not native-platform validation and can differ in performance or emulator behavior.

The outer container uses:

- `--rm`, no named volume, and `--network none`;
- a read-only root filesystem and read-only PCW source bind at `/opt/workflows`;
- all Linux capabilities dropped and `no-new-privileges`;
- non-root UID/GID `65534:65534`;
- limits of 64 PIDs, 256 MiB, and one CPU; and
- no-exec, no-suid, no-device tmpfs for `/tmp` and the synthetic workspace.

The host repository, Docker socket, home, SSH/auth material, credentials, unrelated paths, and writable host directories are not mounted. The container receives only fixed home, locale, and timezone values.

The evidence runner separately owns and confirms cleanup of each check's POSIX process group. That cleans ordinary descendants retaining the group. The outer container supplies the memory, PID, CPU, filesystem, and network containment that the runner does not. Process groups cannot contain a deliberately escaped session, and the container is not protection against a hostile host kernel, Docker daemon, image, emulator, or host administrator.

## Host command and mutation guards

Every host child receives an explicit minimal environment. Docker inspect, run, and residue processes receive only the required host `PATH` plus fixed `LANG`, `LC_ALL`, and `TZ`; inherited Docker configuration, credentials, and other values are absent. Git guard processes receive the same base plus no-system/no-global-config, no-prompt, no-pager, and no-optional-lock controls; inherited `GIT_*` values are absent. `PCW_AUDIT_SMOKE_IMAGE` is read only by the coordinator and is never passed to Docker or the container.

Before and after execution the host runner checks the standalone PCW checkout. It compares exact NUL-delimited status bytes, `HEAD`, index digest, and per-file digests for the documentation, scenario, kernel, Git adapter, composition, evidence, and top-level workflow sources. It also requires no smoke-labeled container or volume before or after. A workflows bind source containing a comma is rejected because Docker's `--mount` grammar could reinterpret it.

## Running

Docker must already be running and the image must already exist locally:

```bash
npm test
npm run smoke
npm run smoke:determinism
```

An alternate already-local image reference may be selected with `PCW_AUDIT_SMOKE_IMAGE`. A missing image fails without a pull. Compatibility requires Node 22 or newer and Git.

Successful smoke stdout is one canonical deterministic JSON summary and stderr is empty. It excludes host/container absolute paths, executable path, argv, environment and output contents, PIDs, random names, timestamps, private terms, Git version, and caller-local ref spelling. The determinism command runs the hardened smoke twice and requires byte-identical summaries.

## Current limits

- Both artifacts use unkeyed integrity and neither authenticates the owner, plan, producer, repository, or execution.
- Evidence-to-evaluation pairing is orchestrator-verified, not cryptographically linked.
- The audit main role still must revalidate the source, test sensitivity, handoffs, and lifecycle state.
- Working-tree double capture detects observed changes but does not lock an actively hostile filesystem.
- The runner does not contain deliberate process-session escape; the outer container is the stronger resource boundary for this fixture.
- This validates one synthetic audit vertical, not documentation, translation, release, cross-repository, database, browser, or remote-provider workflows.
