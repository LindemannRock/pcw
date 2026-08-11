# Release Lifecycle and Readiness Record

## Frozen run

- Record ID:
- Record digest and immutable checkpoint:
- Mode:
- Authority ID and digest:
- Authority issuer capacity:
- Authority checkpoint:
- Baseline snapshot:
- Expected repository state:
- Release profile ID/digest:
- Release type:
- Candidate/version intent:
- Channel and destination scope:
- Allowed selectors/actions:
- Denied selectors/actions:
- Required evidence IDs:
- Separate authorities explicitly not granted:
- Preserved unrelated work:
- Stop conditions:

## Trigger and correction chain

- Owning `S0` snapshot:
- Supplied `S0` to `S1` authorization record ID/digest:
- Supplied `S0` to `S1` repository/evaluation artifact ID/digest:
- Supplied `S0` to `S1` complete change-set artifact ID/digest:
- Supplied `S0` to `S1` provenance record ID/digest and verification status:
- `S1` snapshot:
- Invalidated release dependencies:
- Release correction required:
- New `S1`-bound release authorization record ID/digest:
- `S1` to `S2` repository/evaluation artifact ID/digest:
- `S1` to `S2` complete change-set artifact ID/digest:
- `S2` snapshot or coherent `S1` revalidation:
- Upstream truth unchanged during `S1` to `S2` evidence:

## Candidate identities

- Frozen candidate source identity:
- Exact source/result snapshot:
- Release profile digest:
- Dependency resolution/lock digest:
- Toolchain/build profile digest:
- Candidate/source manifest digest:
- Package-content policy digest:
- Support/compatibility requirement-profile digest:
- Required input claim-set digest/references:

## Final envelope components

- Artifact inventory digest:
- Package-content entry inventory and result digest:
- Completed support/compatibility result-matrix digest:
- Completed lifecycle-scenario result-matrix digest:
- Evidence-set digest/references:
- Authenticated provenance, if externally supplied:
- Final release candidate identity assembled after build:

## Readiness

- `release-ready: false`
- Exact claimed scope:
- Open blockers:
- Unchecked required scope:
- HOLD/deferred/N/A references:
- Validator identity/capability:
- Validation checkpoint:
- Candidate/result snapshot revalidated without candidate-file writes:
- Artifact derivation and byte-digest decision:

## Immutable publication state at readiness checkpoint

- `publication-authorized-at-readiness: false`
- `published-at-readiness: false`
- `post-publication-verified-at-readiness: false`

These historical values are immutable. Later publication and post-publication records reference this readiness record one-way; this record is never backfilled with references to them. The writer does not edit canonical readiness or publication records.

Any candidate, artifact, public promise, dependency, build input, required claim, or evidence mutation after this checkpoint invalidates readiness. Reopen under a new candidate identity and result snapshot; never rewrite this historical record.
