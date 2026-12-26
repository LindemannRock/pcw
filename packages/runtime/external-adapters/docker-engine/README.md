# Docker Engine adapter

This package maps the generic external-runtime supervisor contract to a directly addressed local Docker Engine. It has no registry or plugin loader:

- the default and `./contracts` exports are pure;
- `./acquisition` is the filesystem-only launcher cache boundary;
- `./input-inspection` computes and verifies complete read-only input-tree commitments;
- `./inspection` runs bounded, read-only Docker CLI inspection;
- `./adapter` owns per-run Docker and filesystem side effects.

For the single-container v2 profile the adapter launches exactly one runner-owned container through the cached Docker CLI using `docker container start --attach`. That host process is executed by `runGitEvidence`, so v1 candidate capture, process-group cleanup, output hashing, timeout, and exit classification remain authoritative. The adapter compares that CLI exit with the stopped container's inspected exit and then creates a host-runner sentinel bound to the challenge and v2 command digest. The sentinel is not guest-emitted proof.

The container is created with no network or published ports, a read-only root and read-only bind mounts, bounded container-owned `/tmp`, a fixed non-root UID/GID, all capabilities dropped, `no-new-privileges`, no devices, no secrets, no socket mount, bounded CPU/memory/swap/PIDs, closed stdin, and no TTY. Exact entrypoint/interpreter, arguments, effective environment (including image defaults), mounts, tmpfs, workdir, hostname, labels, restart policy, image content ID, and limits are inspected before start. Interpreted candidate executables must map inside the candidate mount unless they are an exact guest-manifest tool.

Every mounted input has a deterministic complete-tree commitment over UTF-8-sorted relative paths, entry type, permission mode, byte count, and SHA-256 of regular-file bytes or raw symlink payload bytes. The adapter never dereferences links while hashing. It re-inspects every input before container creation, immediately before execution, immediately after evidence, and during finalization. This detects observed drift; it does not defeat a hostile same-user replacement race between inspection and the Docker daemon opening a bind source.

Launcher bytes are copied before authority construction to a runner-owned content-addressed cache using no-follow regular-file operations, exclusive creation, fsync, mode `0500`, rehashing, and an integrity manifest. Cache entries are retained state and have no automatic garbage collection. A missing or changed entry blocks a run. A caller may remove a retained test entry only after proving no incomplete journal refers to it.

Docker inherited configuration is not used. Every command receives only an exact local Unix endpoint and an empty runner-owned Docker config. Remote engines, contexts, credential helpers, CLI plugins, builds, pulls, loads, tags, and shell fallback are outside the contract.

The daemon executable cannot be acquired into the runner cache. Repeated sanitized engine API/version/platform facts, the immutable local image ID, and a separately anchored guest-tool manifest are bound as an externally trusted local TCB. This package does not claim provenance against a hostile local engine, daemon replacement, or hostile same-user replacement of runner-owned roots.

Docker receives an exact process-local environment. `DOCKER_CONFIG` points at the validated runner-owned configuration directory, while `HOME` is fixed to `/var/empty` so host integrations such as Docker Desktop cannot write logging or credential state into the configuration root and invalidate its zero-residue contract. No inherited Docker context, credential helper, home, or routing variable is passed.

Runtime drift blocks evidence issuance. OOM, daemon error, dead, or restarting states are runner failures, not ordinary nonzero evidence. Cleanup sends TERM and observes bounded container exit; only a still-running resource returns control to the supervisor's separately journaled KILL path. Once a journaled resource may exist, cleanup remains available through only the configured local endpoint, the separately validated empty preparation config, and exact challenge ownership. A missing or corrupt per-run config therefore cannot strand the container, but remains no-touch residue and blocks cleanup confirmation. Drift never broadens cleanup to a foreign name or label.

The first real package profile runs unchanged `composer ci` with task-owned committed plugin/Base/logging clones and an exact task-owned dependency-tree copy, all mounted read-only. It uses the existing single-container, network-none v2 contract and issues no database or network capability. `composer ci:full` uses the [multi-container profile](../../external-profiles/runner-private-network/). DDEV and Act remain outside these evidence adapters.
