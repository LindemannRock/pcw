# PCW Orchestrator

This private workspace package implements the run commands bundled with the [standalone CLI](../../product/cli/README.md). It coordinates an externally authorized run, declared implementer handoff, result submission, distinct-actor validation, interruption, inspectable storage, and offline verification.

It intentionally has no capability to mutate source, execute workflow checks, load keys, sign records, use a network, interpret domain closure, or turn declared actor strings into authenticated identities. `show` and `verify` use a separate read-only store path and never create or repair missing layout on success or failure. See [`contract.md`](contract.md) for the complete version-1 command, profile, authority, lifecycle, store, output, and threat-boundary contracts.

From this directory after installing the workspace dependencies, validate the generic example:

```sh
node src/cli.mjs profile validate --profile ./examples/generic-profile.json
```

Acquire the exact current target snapshot needed by an external authority envelope:

```sh
node src/cli.mjs target snapshot --target ../../..
```

Snapshot acquisition is read-only and grants no authority.

Before starting a run, obtain external approval for an authority envelope matching the snapshot and profile. For a local installation, use `npx pcw run start` to create the run in an external store. The implementer uses `npx pcw run begin` and `npx pcw run submit`; a different actor uses `npx pcw run validate`. Use `npx pcw run show` to inspect the run and `npx pcw run verify` to check the stored history. See the [command contract](contract.md) for required arguments.
