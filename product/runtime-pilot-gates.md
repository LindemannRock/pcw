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

Status: **next runtime profile, after the completed strict `composer ci` pilot**.

`composer ci:full` adds PHPUnit against Craft and requires a database. It therefore needs PCW-owned multi-container orchestration and an isolated internal network. Network-none must not be relaxed or reinterpreted to admit it. A new versioned runtime profile must explicitly bind the application and database images, internal network, database initialization, exact service identities, writable state, readiness, limits, teardown, and zero residue before this gate may run.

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
- `composer ci:full` split from `composer ci`; it moved behind the strict pilot and requires a new versioned multi-container/internal-network profile.
- DDEV moved from a proposed future adapter to permanently outside PCW evidence execution. It remains a human development convenience and was not run.
- Act moved from a later adapter prerequisite to indefinite deferral. It was not run or silently dropped.
- Existing DDEV and Act recipe records remain unchanged and inert. No version-1 or version-2 evidence meaning is reinterpreted.
