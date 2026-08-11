# Linked Proof

This Node.js 22+ prototype links one internally valid Git evidence-run artifact to one internally valid evaluation artifact. It has declared workspace dependencies on composition, evidence, and the kernel. It verifies that both embedded artifacts describe the same externally anchored kernel authorization and declared pre-authorized plan commitment, baseline and result repository state, and exact evidence-record set, then produces one deterministic content-addressed bundle that can be verified offline.

This package provides unkeyed SHA-256 content linkage. Relative to an externally supplied composite authority digest, it binds the authorization and declared plan commitment and rejects mismatched internally valid artifacts that honestly retain their different plan digest. It does **not** authenticate a producer or owner, prove which plan executed, establish trust, issue approval, sign content, or close a workflow lifecycle. The bundle-contained digest is never an external trust anchor.

## Public API

```js
import {
  computeLinkedAuthorityDigest,
  createLinkedProofBundle,
  LinkedProofError,
  verifyLinkedProofBundle,
} from '@proof-carrying-workflows/linked-proof';

const evidencePlan = {
  id: 'plan:authorized-checks',
  fullPlanDigest: 'sha256:...',
};

// Freeze this before execution from the authorized plan summary, not a produced artifact.
const expectedAuthorityDigest = computeLinkedAuthorityDigest({
  version: '1',
  authorization,
  evidencePlan,
});

const bundle = createLinkedProofBundle({
  version: '1',
  authorization,
  evidencePlan,
  expectedAuthorityDigest,
  evidenceArtifact,
  evaluationArtifact,
});

const verification = verifyLinkedProofBundle(bundle, {expectedAuthorityDigest});
```

The pure helper accepts exactly the version, canonicalizable kernel authorization, and sanitized evidence-plan summary. It never accepts a raw plan, command, executable, environment, or output. The authority session computes and retains this digest after the authorized raw plan's full digest is available and before evidence execution. The builder receives the same plan summary separately from the produced evidence artifact; it never derives the external anchor from that artifact.

Building and verification both require the composite digest supplied through the external authority channel. Computing a digest from bundle content during verification would defeat the external-anchor requirement. The canonical preimage below makes independent implementations possible without granting the verifier a fallback mode.

The verifier returns canonical data with `valid: true`, the bundle digest, external composite authority digest, and evaluation decision. Here, `valid` means only structural validity, embedded-artifact internal validity, and linkage consistency for the records presented. It never means execution authenticity, producer identity, authority ownership, approval, or trust. A linked bundle remains valid when its internally consistent evaluation decision is `reject`. Invalid input throws `LinkedProofError` with a stable generic code and message.

The library path is synchronous and imports no filesystem, repository adapter, child-process, or network module. It relies inward on the existing synchronous offline evidence and evaluation verifiers and stable kernel validation and serialization contracts.

## Version 1 bundle

The exact top-level fields are:

```text
version
format
authority
  algorithm
  authorization
  digest
  evidencePlan
    id
    fullPlanDigest
  preimageFormat
evidenceArtifact
evaluationArtifact
linkage
  authorityDigest
  evidenceArtifactDigest
  evaluationArtifactDigest
  evidencePlan
    id
    fullPlanDigest
  repositoryState
    version
    baselineSnapshot
    resultSnapshot
  evidenceRecordSetDigest
  evaluationDecision
integrity
  algorithm
  digest
  preimageFormat
```

Unknown or missing fields reject at every linked-proof layer. The complete embedded artifacts make later verification independent of the repository and evidence runner. The verifier does not reacquire repository state.

All hashes use `sha256:<lowercase-hex>`. Their UTF-8 preimages are the kernel's newline-terminated stable JSON serialization of these recursively key-sorted records:

- composite authority: `{version, format: "proof-carrying-workflows.linked-proof-composite-authority-content", authorization, evidencePlan: {id, fullPlanDigest}}`;
- evidence-record set: `{version, format: "proof-carrying-workflows.linked-proof-evidence-record-set-content", records}`;
- bundle: all top-level bundle content except `integrity`, with format `proof-carrying-workflows.linked-proof-bundle`.

Authorization action, selector, and required-evidence arrays use the accepted kernel/composition semantic-set ordering before composite authority hashing. The plan ID and full-plan digest are exact. Evidence records retain the ordering required and verified by the embedded artifact contracts.

The verifier independently checks embedded artifact integrity and semantics, bundle integrity, the external authority anchor, every baseline/result endpoint, authorization identity, the exact evidence-record set, and every recorded linkage summary field. Recorded summaries are never trusted without recomputation. See [contract.md](contract.md) for the complete linkage invariants.

## Command line

The build command accepts the authorization and independently retained plan-summary files, both produced artifacts, and the required external composite digest:

```sh
node src/build-cli.mjs \
  --authorization authority.json \
  --evidence-plan evidence-plan-summary.json \
  --expected-authority-digest sha256:... \
  --evidence evidence-artifact.json \
  --evaluation evaluation-artifact.json
```

It writes canonical JSON only to stdout and writes nothing to disk. Exit code `0` means a valid bundle whose evaluation decision is `accept`; `1` means a valid bundle whose decision is `reject`; `2` means invocation, read, artifact, anchor, or linkage failure.

The verify command also requires the external digest:

```sh
node src/verify-cli.mjs \
  --bundle linked-proof.json \
  --expected-authority-digest sha256:...
```

It exits `0` for any valid bundle, whether the evaluation decision is `accept` or `reject`, and `2` for invalid input. Both commands require every documented flag exactly once, emit canonical JSON only on stdout, keep stderr empty, and return stable sanitized failure envelopes without input paths, sensitive values, or stacks.

## Privacy and determinism

The linker adds no repository location, input path, raw command, output, environment, credential, timestamp, host fact, ref spelling, randomness, or diagnostic. Accepted embedded artifacts remain complete and unchanged. Equivalent semantic input ordering produces byte-identical bundles.

## Unkeyed trust boundary

The composite anchor commits to the authorization and the **declared** evidence plan ID and full digest. It catches accidental or honest mix-and-match when an evidence artifact retains a different plan digest. It cannot prove that the declared plan actually executed.

The current evidence artifact is unkeyed and omits the raw plan. Its offline verifier can validate the shape of `plan.fullPlanDigest`, but cannot recompute that digest or authenticate the producer. A party able to replace the artifact can run a different plan, relabel the artifact's declared full-plan digest to the authorized value, recompute the public unkeyed evidence, evaluation, and bundle integrity fields, and produce a structurally valid linked bundle under the expected composite anchor. That is artifact fabrication and execution-truth failure, not an undetected mismatch among the presented records. The adversarial regression suite preserves this exact known behavior so `valid` cannot silently acquire a stronger meaning.

Closing this boundary requires authenticated runner output or an equivalent trusted execution record, plus explicit trust policy and key lifecycle. Embedding or externally hashing a raw plan alone is insufficient because it still does not prove that the recorded results came from executing that plan.

## Limits

- Unkeyed digests provide consistency and honest mismatch detection only relative to a separately retained external composite digest that commits to both authorization and the declared plan ID/full digest.
- There is no identity authentication, signature, key management, trust policy, approval, or execution proof.
- The package links artifacts already created by bounded producers; it neither runs checks nor captures a repository.
- The evaluation decision remains data. Workflow specifications decide readiness, currentness, closure, and publication states.
- The package remains private and unpublished even though its workspace dependencies, exports, and commands are now explicit and isolation-tested.
