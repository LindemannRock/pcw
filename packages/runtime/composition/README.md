# Evaluation Composition and Artifacts

This Node.js 22 package is the thin, read-only outer composition layer for Proof-Carrying Workflows. It connects an accepted Git capture API to the pure evaluator and emits one deterministic, portable evaluation artifact. The package is an unpublished private prototype with declared dependencies on the Git adapter and kernel; no license, publication, or standalone-distribution readiness is declared.

The public library exports `composeGitEvaluation(request)`, `verifyEvaluationArtifact(artifact)`, and `CompositionError` through `@proof-carrying-workflows/composition`. Its Git adapter and kernel imports resolve through declared package dependencies; private implementation modules are not exported.

## Composition request

The request has this exact version-1 shape:

```json
{
  "version": "1",
  "capture": {
    "mode": "working-tree",
    "repositoryPath": "/process/local/repository",
    "baselineRevision": "main"
  },
  "authorization": {
    "version": "1",
    "id": "owner:authorized-work",
    "baselineSnapshot": "git-tree:sha1:1111111111111111111111111111111111111111",
    "allowedPathSelectors": [{"kind": "glob", "value": "src/**"}],
    "deniedPathSelectors": [],
    "allowedActions": ["add", "modify"],
    "requiredEvidence": ["tests"]
  },
  "evidence": {
    "version": "1",
    "records": [
      {
        "id": "tests",
        "result": "pass",
        "resultSnapshot": "git-worktree:sha256:2222222222222222222222222222222222222222222222222222222222222222"
      }
    ]
  },
  "claims": {"version": "1", "claims": []}
}
```

Committed capture replaces `capture` with exactly:

```json
{
  "mode": "committed-revisions",
  "repositoryPath": "/process/local/repository",
  "baselineRevision": "main~1",
  "resultRevision": "main"
}
```

Unknown, missing, legacy, and mode-inapplicable fields reject. Authorization and claims use the kernel's exact version-1 contracts. `evidence` is a composition wrapper around kernel evidence records. Composition neither runs a check nor makes an unbound record current. Records may remain caller declarations or may be supplied after separate verification and extraction from the neighboring evidence runner's artifact. Version 1 does not embed that artifact or cryptographically link it to the evaluation artifact. A required record counts only when it passes and its `resultSnapshot` equals the captured result snapshot.

Composition calls exactly the selected adapter API. It copies the adapter's repository state and change-set endpoints and changes into the kernel input, replacing only the adapter's required empty evidence array with `evidence.records`. A structurally valid kernel `reject` is a successful composition result and is recorded in an artifact; it is not a composition error.

Before evaluation, composition normalizes arrays whose semantics are sets:

- authorization path selectors sort by `kind` then `value`;
- allowed actions and required-evidence IDs sort by value;
- evidence records and claims sort by ID;
- each claim's dependency selectors sort by `kind` then `value`;
- adapter changes retain their canonical path-then-action order.

Duplicates are not removed and remain contract errors. Object keys are recursively canonicalized. Meaningful sequence is not otherwise rewritten.

## Artifact contract

Success returns this exact top-level concept:

```json
{
  "version": "1",
  "format": "proof-carrying-workflows.evaluation-artifact",
  "capture": {"...": "complete portable Git adapter envelope"},
  "evaluationInput": {"...": "normalized complete kernel input"},
  "evaluation": {"...": "kernel result, including accept or reject"},
  "integrity": {
    "algorithm": "sha256",
    "digest": "sha256:<64 lowercase hexadecimal digits>",
    "preimageFormat": "proof-carrying-workflows.evaluation-artifact-content"
  }
}
```

The integrity preimage is exactly the artifact object without `integrity`, containing only `version`, `format`, `capture`, `evaluationInput`, and `evaluation`. The digest is SHA-256 over the UTF-8 bytes from the kernel stable serializer: recursively sorted object keys, two-space JSON indentation, and one final newline.

The artifact excludes the repository path, caller ref spellings, input file paths, timestamps, environment, Git version, randomness, and diagnostics. Commit and tree object IDs retained by the adapter are portable provider provenance, not caller-local identifiers.

## Offline verification

`verifyEvaluationArtifact` is synchronous and imports no repository adapter, command runner, or filesystem API. It:

1. requires the exact artifact structure, version, format, and integrity fields;
2. recomputes the artifact digest;
3. validates and re-evaluates the complete kernel input;
4. requires canonical equality with the recorded evaluation;
5. requires exact repository-state and change-set agreement between capture and evaluation input, allowing caller evidence only in the latter;
6. validates the selected Git envelope and its portable object-format and object-ID relationships;
7. for working-tree capture, requires a sorted one-to-one relationship between detailed provenance entries and public changes and recomputes the adapter's documented result snapshot preimage.

A successful result is exactly:

```json
{
  "artifactDigest": "sha256:<64 lowercase hexadecimal digits>",
  "decision": "accept",
  "valid": true,
  "version": "1"
}
```

`decision` may also be `reject`: artifact validity and workflow evaluation are different facts. Verification works after the source repository is unavailable because it reads only the supplied in-memory artifact.

Integrity is tamper and accidental-corruption detection, not authentication. Anyone able to change an artifact can recompute an unkeyed digest. A fully self-consistent artifact from an untrusted producer remains untrusted. The verifier does not establish repository ownership, authorization authenticity, evidence truth, producer identity, review independence, or workflow approval.

## CLIs

Compose a working-tree artifact:

```bash
node src/compose-cli.mjs \
  --capture working-tree \
  --repository /process/local/repository \
  --baseline main \
  --authorization authorization.json \
  --evidence evidence.json \
  --claims claims.json
```

Committed mode is `--capture committed-revisions` and additionally requires `--result REV`. Working-tree mode rejects `--result`. Each option is required exactly once; duplicate, unknown, missing, and mode-inapplicable options reject.

The compose CLI writes only JSON to stdout and leaves stderr empty:

- exit `0`: valid artifact with recorded decision `accept`;
- exit `1`: valid artifact with recorded decision `reject`;
- exit `2`: invocation, file-read, capture, contract, or composition failure.

Verify a persisted artifact without its repository:

```bash
node src/verify-cli.mjs --artifact evaluation-artifact.json
```

The verify CLI requires exactly that option, writes only JSON to stdout, and leaves stderr empty. Exit `0` means the artifact is valid even when its recorded decision is `reject`; exit `2` means invocation, read, integrity, or internal-consistency failure. Neither CLI writes files. Callers may redirect stdout when persistence is desired. Failure envelopes use stable generic codes and messages and do not echo paths, refs, Git diagnostics, input values, environment, or stacks.

## Capability and trust boundary

Composition acquires repository state through the bounded read-only Git adapter and evaluates supplied records. It does not execute evidence commands, verify the separate evidence-run artifact, access a network, issue or authenticate authorization, approve work, sign artifacts, persist results, modify or clean repositories, or make audit, documentation, translation, release, or testing lifecycle decisions.

Run tests with `npm test`.
