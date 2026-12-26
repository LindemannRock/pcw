# Runtime pilot gates

This record keeps the ordered runtime pilot plan explicit. A familiar development command is not evidence until PCW owns and verifies the command's complete runtime boundary.

## Direct Docker Engine

Status: **mechanics pilot complete**.

The direct-Docker adapter ran pass, ordinary-fail, and timeout cases with one immutable already-local image, a separately retained guest-tool manifest, one read-only committed candidate input, network disabled, bounded resources, and challenge-owned cleanup. Independent inspection found no PCW-labelled container or pilot task-root residue. This qualifies only that synthetic direct-engine mapping; it does not qualify a real plugin check or the Docker daemon as hostile-host provenance.

## Composer `ci`

Status: **strict pilot complete under the existing runtime-v2 contract**.

`composer ci` is the highest-frequency package gate and contains PHPStan plus ECS. It needs PHP, Composer, the exact plugin snapshot, and the exact dependency tree. It does not need a database, an external network, DDEV, or adopter-owned service state.

The pilot must therefore run the unchanged Composer script in one PCW-owned ephemeral container with:

- an immutable already-local image and separately anchored PHP and Composer bytes;
- one exact committed plugin snapshot and one exact read-only dependency input;
- network mode `none`, no published ports, no host socket, no devices, no secrets, a non-root user, a read-only root filesystem, dropped capabilities, and `no-new-privileges`;
- bounded CPU, memory, processes, time, output, and container-owned temporary storage;
- exact before/after input commitments, a real unchanged version-1 evidence artifact, a signed version-2 runtime observation, and challenge-owned zero-residue cleanup.

The first real run passed against redirect-manager at exact snapshot `git-tree:sha1:b46cffef8cbc9ecbd9327c752cf15a106b25f273`. PCW copied the committed plugin, Base, logging-library, and 616 MB dependency tree into task-owned inputs; committed all four exact read-only tree digests; ran the unchanged `composer ci` script in an immutable already-local PHP image; and produced plan `sha256:c10f826ea3208ef9723c270f6ba426c2222609ec2962681e6c677c504cc93ac9`, authority `sha256:1db0ea716cce937931f305e1fb7b0ece0b91618e3a9306e836417bab7c151359`, v1 evidence artifact `sha256:e67567cf8407ced750c3b681792ce5b7fa48201dda125e700ba3b99c7e4d6166`, and v2 observation `sha256:8112913d44aeebef8931937b407f1a1c51eb141792c774167d03a63346198210`. Offline verification classified the check `pass`; the live plugin/Base/logging repositories remained clean and exact; final inventory found no PCW-labelled container or task root.

This is a Docker-adapter profile under the existing version-2 single-container contract. It does not change the generic runtime schema and does not use or qualify DDEV. The locally built PHP image is bound by immutable content ID and exact PHP/Composer bytes, but its upstream build provenance is not established; the Docker daemon remains an externally trusted local TCB.

## Composer `ci:full`

Status: **strict runner-private-network profile and suite-topology pilot complete**.

`composer ci:full` adds PHPUnit against Craft and requires a database. It therefore runs under the separate version-1 `runner-private-network` profile rather than relaxing or reinterpreting network-none. The profile commits one immutable application image, one immutable database image, a single PCW-owned internal bridge, fixed `db` alias, no external egress, no published ports, exact database environment/readiness commitments, exact tool bytes, bounded writable tmpfs state, and cleanup for both containers, the network, and temporary configuration.

The first real redirect-manager run passed at the same exact candidate snapshot as `composer ci`. It used task-owned read-only plugin/vendor/Base/logging inputs, immutable arm64 PHP and amd64 MySQL 8.4 images, and exact PHP/Composer/`mysqladmin` bytes. The signed result bound plan `sha256:97895d72b30e545a4fed0fc7c533e40459ac60fec003c387e2ad42deec13504d`, authority `sha256:5e7f3db42664ff2bc78fb13d183e4d42ba58dafe6094a57097822b1b62d14280`, v1 evidence `sha256:b5472ff64fbf46a62f3c63c8f4688a57b42947e81435b0e30b36f6967fc88037`, and observation `sha256:fb3eb02626a42ad216e12f5e96372e861ee82417c69cff8e9c735679d8935842`. Source repositories remained exact and final inspection found zero owned containers, networks, or task roots.

This proves the caught pass/cleanup path only. The profile explicitly records `crashRecovery: not-claimed`; durable recovery after abrupt host-process, daemon, or power loss remains a production gate.

A second real run at candidate snapshot `git-tree:sha1:acbbb24d1db47766aa9634362f1a40cebdfa4837` retained the verified result and registered only a technical `(quality-gate, composer-ci-full)` claim in a temporary suite store. With the exact redirect-manager, Base, and logging-library snapshots registered, the claim evaluated `current`. A committed `src/**` change made only in a disposable Base clone produced a cross-target dependency transition; after the clone was deleted, offline evaluation returned `invalidated`. The store and clone were removed after verification. This proves claim registration and Base fanout mechanics, not audit closure, domain currentness, release readiness, vendor-directory currentness after capture, or durable store retention.

## DDEV

Status: **outside the evidence-runtime roadmap**.

DDEV remains an adopter-owned human development convenience. Its live project, shared containers, databases, router, SSH agent, synchronization state, mounted workspace, dependency state, and generated configuration are mutable shared infrastructure. PCW will not attempt to admit or relabel that project as evidence infrastructure, and it will not build a DDEV evidence adapter.

Existing Craft DDEV recipe descriptors remain inert compatibility and invocation metadata. Their version-1 launcher-byte binding is intentionally insufficient for runtime provenance. Evidence gates run the same underlying package commands in runners PCW owns.

## Act quality gates

Status: **deferred indefinitely**.

Act is a CI-parity convenience already checked by real CI on push. Its external actions, job and service containers, package acquisition, networking, and descendant state have the highest containment cost and the lowest additional evidence value of the three gates. PCW will not build an Act evidence adapter on the current roadmap. The existing wrapper/recipe remains inert compatibility metadata and is not runtime provenance.

## Plan tracking

- Direct Docker mechanics remain complete; no broader qualification was inferred.
- `composer ci` moved into the immediate pilot slot and completed under the existing version-2 single-container, network-none contract.
- `composer ci:full` split from `composer ci`, moved behind the strict pilot, and has now completed under its distinct versioned multi-container/internal-network profile. Abrupt-process recovery remains open and was not absorbed into the pass result.
- DDEV moved from a proposed future adapter to permanently outside PCW evidence execution. It remains a human development convenience and was not run.
- Act moved from a later adapter prerequisite to indefinite deferral. It was not run or silently dropped.
- Existing DDEV and Act recipe records remain unchanged and inert. No version-1 or version-2 evidence meaning is reinterpreted.
