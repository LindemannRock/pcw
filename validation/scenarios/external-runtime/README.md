# External-Runtime Validation Scenarios

This private scenario owns cross-package validation only: the genuine version-1 Git-evidence summary bridge, injected Docker-adapter integration, and the explicit opt-in real Docker pilot. The generic version-2 contracts, supervisor, signed provenance, cleanup recovery, and pure combined verifier invariants are owned and run by `@proof-carrying-workflows/external-runtime` itself.

The fake engine emits only synthetic fixture data. Its unchanged version-1 evidence artifact is a synthetic host-launch record used to prove format preservation and v1/v2 result correspondence; it is not evidence that a real external engine or command ran.

The cross-package bridge test proves that the supervisor derives version-2 results from a genuine `runGitEvidence` artifact and rejects mixed adapter result shapes. Docker-adapter tests remain here because they span the generic supervisor, Git capture/evidence, and the concrete adapter. Every test uses a fresh canonical temporary directory and removes it in `finally`.

## Direct Docker pilot

The modular `src/docker-pilot/` slice is a separate explicit capability inside this validation package. `npm run pilot:docker --workspace @proof-carrying-workflows/external-runtime-validation` stops with a sanitized blocker unless all independent anchors are supplied: `PCW_DOCKER_PILOT=1`; an absolute canonical `PCW_DOCKER_LAUNCHER` plus `PCW_DOCKER_LAUNCHER_DIGEST`; an already-local immutable `PCW_DOCKER_IMAGE_ID`; an absolute canonical `PCW_DOCKER_GUEST_MANIFEST` plus `PCW_DOCKER_GUEST_MANIFEST_DIGEST`; and an exact `PCW_DOCKER_PLATFORM` (`amd64` or `arm64`). The manifest is read as a bounded regular no-follow file before its internal integrity contract is checked.

When every gate passes, the pilot creates only a task-owned synthetic committed Git repository, test launcher cache, per-run config directories, journals, and challenge-labelled containers under an exact temporary root. It runs pass, ordinary-fail, and timeout/forced-cleanup scenarios through the real Docker CLI and real `runGitEvidence`, verifies zero container/config residue and terminal journals, then removes the temporary root. It never pulls, builds, tags, loads, installs, opens a network, uses a remote engine, invokes a shell, or touches a Craft plugin.

The test launcher cache is deleted only after every present journal is terminal, the per-run config inventory is empty, and fresh exact label/name queries prove zero owned containers for every started challenge. If that proof fails, the task root is retained and the local CLI returns only an opaque retained-residue handle. The handle is not a recovery descriptor: this pilot does not persist sufficient signing/configuration input or offer a recovery command, so manual operator inspection and cleanup are required. No cache garbage collection is attempted and no local path enters a portable evidence artifact.

The pilot does not establish hostile-daemon or daemon-binary provenance. Its sentinel is created by the host runner only after the v1 Docker CLI exit matches the stopped-container exit. Abrupt-process durable recovery remains exhaustively covered by the injected lifecycle matrix; the real pilot does not yet claim a real-host `SIGKILL` recovery proof.
