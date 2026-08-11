# External Runtime v2

This private Node.js 22+ prototype defines the profile-independent generic external-runtime boundary. It contains no Docker, DDEV, Act, Composer, PHP, remote-engine, or network implementation itself; concrete engines live in the separate `packages/runtime/external-adapters/` family.

Package-local tests own the strict contracts, supervisor lifecycle, durable intent journal, stop/kill/wait/remove cleanup, zero-residue inventory, interruption and failure classification, prefix recovery, and offline verification invariants. Optional validation scenarios retain only cross-package evidence bridges, concrete adapter integration, and the explicitly gated real-engine pilot.

The package has three capability layers:

- the default export and `./contracts` validate and digest strict version-2 plans, authorities, observations, and envelopes without filesystem, repository, process, or network access;
- `./verification` performs pure offline combined verification and is the only API allowed to extract kernel evidence records from an external-runtime envelope; and
- `./supervisor` owns a durable local journal and cleanup/recovery state machine around an injected adapter. It imports filesystem APIs but no child-process, network, Docker, DDEV, or Act capability.

## Records and anchors

The process-local `external-runtime-plan` contains exact canonical absolute paths, raw argv, and raw environment values. It is never portable. Adapter, launcher, command, interpreter, input, and mount paths reject lexical traversal, duplicate or trailing components, and noncanonical spelling. Runtime identity versions use a portable token grammar and cannot carry paths, whitespace, or arbitrary private text. Input/mount sources additionally reject home, root, runtime, credential, and socket paths while allowing runner-owned `/tmp` and `/private/tmp` fixtures. Credential-shaped environment names, remote endpoints, mutable image tags, writable mounts, network access, published ports, root execution, devices, secrets, host sockets, borrowed resources, and unbounded limits reject.

Every input is classified as exactly one of `candidate`, `shared-dependency`, or `configuration`; exactly one candidate is required. Every input has a unique source and exactly one matching read-only mount whose input ID, kind, source commitment, and content digest agree; every mount target is unique. Orphan, unmounted, duplicate, ambiguous, overlaid, and external-resource inputs reject. Scratch remains a runner-owned resource rather than an input.

Every check carries an exact executable content commitment and a nonempty ordered set of existing toolchain IDs. Invocation is explicitly either direct with no interpreter or interpreted by a canonical-path interpreter whose ID and content digest match one of those toolchain commitments. The command-definition digest covers executable identity, invocation policy, toolchain references, argv, environment, and target exit. Portable authority retains the sanitized executable/interpreter commitments and toolchain IDs without raw paths or command material.

The portable `external-runtime-authority` replaces raw material with explicit commitments. It binds the exact full-plan digest, ordered command-definition digests, a unique external challenge, candidate endpoints, local adapter/launcher/engine identities, Linux platform and architecture, immutable image content ID, toolchain/input/mount/environment commitments, network and security settings, exact CPU/memory/PID/time/output limits, runner-owned resource kinds, zero-residue requirement, and a distinct runtime trust-policy reference. Verification always requires independently retained expected plan, authority, and policy digests.

The sanitized observation repeats the committed runtime facts, candidate endpoints, ordered ordinary results, output counts and digests, challenge-bound sentinel digests, the actual durable journal-chain head at the `cleanup-confirmed` transition, a separately recomputable owned-resource summary digest, and a zero-resource inventory digest. Per-check output and the aggregate output across the ordered run must both remain within the one run-authority limit. Observation SHA-256 integrity is structural and unkeyed. The outer Ed25519 attestation signs the exact authority, plan, unchanged v1 evidence artifact, observation, candidate, record-set, challenge, and runtime-policy subject under the distinct `external-runtime-runner` role.

An `evidence-runner` version-1 policy or key never authorizes version 2. Version-1 `executableDigest` and `cleanupConfirmed` remain host-launch facts and are never reinterpreted as engine, image, toolchain, containment, or external-resource proof.

## Result and cleanup boundary

Only a complete, stable, provenance-conforming run with a valid challenge/command/exit sentinel and confirmed zero residue can produce an envelope. Exit `0` is ordinary `pass`; an ordinarily completed nonzero exit is ordinary `fail`. Launch, engine, provenance, candidate or sentinel drift, timeout, output overflow, OOM, signal, engine loss, unjournaled/detached resources, or cleanup failure is a runner failure and produces no successful envelope or kernel evidence.

The supervisor records an fsynced intent before every resource creation, then records creation, execution, graceful stop or forced kill, wait, remove, and post-cleanup inventory transitions in an append-only hash-chained journal. Journal paths must be canonical, and creation validates each existing ancestor as a real non-symlink directory before creating the next component; recovery accepts only canonical contained regular non-symlink files; creation and every append use POSIX no-follow opens. Ownership uses one unique challenge label. Pre-existing collisions reject without cleanup. Recovery replays only exact journal/challenge ownership, is idempotent, and keeps concurrent challenges separate. Catchable failures and `AbortSignal` cancellation clean immediately; SIGKILL, power loss, daemon loss, and host failure necessarily require a later recovery invocation. Failed or pending cleanup remains a failure report, never evidence.

An adapter result is one of two exact, mutually exclusive shapes. The original raw form supplies candidate, raw output bytes, and sentinels. The additive summary form supplies an already strictly verified unchanged v1 evidence artifact and sentinels; candidate endpoints, classification, exit code, and output counts/digests are projected only from that artifact, so no raw output is retained. Mixed, partial, and unknown result fields reject. An optional adapter finalizer can repeat external identity checks after cleanup; finalization drift yields no envelope without preventing the already completed ownership-safe cleanup.

## Verification order and limitations

The pure combined verifier checks external anchors, optional raw plan, unchanged v1 artifact, observation integrity and authority conformance, sentinel and v1/v2 result correspondence, candidate endpoints, cleanup ownership proof, signed subject, and externally anchored runtime policy before returning detached kernel evidence records.

The positive claim is narrow: an active policy-authorized `external-runtime-runner` key signed the exact internally consistent subject presented to verification. A concrete adapter may strengthen launcher acquisition and engine inspection, but the generic contract does not itself establish hostile-host command identity. No-follow journal opens prevent ordinary symlink substitution, but an actively hostile host able to replace canonical parent directories or mutate opened storage remains outside this prototype's boundary. The signature does not prove command assertions are true, the runner or host is honest, hostile-host isolation, upstream image/tool provenance, immutable history, actor identity, owner approval, Base authority, DDEV/Act parity, audit closure, documentation/localization currentness, or release readiness.

The package is private and unpublished. The direct-Docker adapter is an outward consumer and does not change these portable contracts.
