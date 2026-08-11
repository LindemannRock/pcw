# Authorized Release Writer Handoff

## Frozen by authority issuer before delegation

- Authority ID/digest:
- Issuer capacity:
- Immutable checkpoint:
- Mode and release type:
- Baseline snapshot (`S1` when trigger-driven):
- Candidate/version/channel intent:
- Release-profile digest:
- Exact allowed typed selectors/actions:
- Exact denied typed selectors/actions:
- Authorized release-owned metadata/manifests/checklists:
- Authorized bounded generators and output paths:
- Required evidence IDs and result bindings:
- Preserved unrelated changes:
- Resource, privacy, cleanup, and stop conditions:
- Separate capabilities not granted:

The writer must not modify this section. Expansion requires a new authority, baseline, and checkpoint.

## Writer reconfirmation

- Actual starting snapshot:
- Authority digest matched:
- Repository state matched:
- Writable boundary confirmed:
- HOLD or stop before editing:

## Writer return

- Result snapshot:
- Complete changed paths/actions:
- Generated artifact logical IDs/digests:
- Evidence records and runner status:
- Candidate mutation check:
- Upstream truth preservation:
- Unrelated work preservation:
- Cleanup result:
- Failed, skipped, deferred, N/A, or HOLD rows:
- Exact revalidation request:
- Scope expansion refused or needed:

The writer does not set readiness, publication authorization, publication, or post-publication verification state.
