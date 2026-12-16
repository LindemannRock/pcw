# PCW Orchestrator

This private package is the first vendor-neutral product entry point for Proof-Carrying Workflows. It coordinates an externally authorized run, declared implementer handoff, result submission, distinct-actor validation, interruption, inspectable storage, and offline verification.

It intentionally has no capability to mutate source, execute workflow checks, load keys, sign records, use a network, interpret domain closure, or turn declared actor strings into authenticated identities. `show` and `verify` use a separate read-only store path and never create or repair missing layout on success or failure. See [`contract.md`](contract.md) for the complete version-1 command, profile, authority, lifecycle, store, output, and threat-boundary contracts.

Validate the generic example:

```sh
pcw profile validate --profile ./examples/generic-profile.json
```

Acquire the exact current target snapshot needed by an external authority envelope:

```sh
pcw target snapshot --target ./repository
```

Snapshot acquisition is read-only and grants no authority.

A caller then obtains a Git working-tree snapshot through the public Git adapter, creates and externally approves a matching authority envelope, and starts a run with `pcw run start`. Subsequent `begin`, `submit`, `validate`, `show`, and `verify` commands operate only on the explicit external run store. The CLI is still a private prototype. Workflow-specific Craft mappings and evidence plans are a later profile milestone.
