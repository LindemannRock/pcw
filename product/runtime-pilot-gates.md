# Runtime pilot gates

This record keeps the ordered runtime pilot plan explicit. A later tool in the sequence does not inherit qualification from an earlier one, and a familiar local command is not evidence until its complete runtime boundary is represented and verified.

## Direct Docker Engine

Status: **mechanics pilot complete**.

The direct-Docker adapter ran pass, ordinary-fail, and timeout cases with one immutable already-local image, a separately retained guest-tool manifest, one read-only committed candidate input, network disabled, bounded resources, and challenge-owned cleanup. Independent inspection found no PCW-labelled container or pilot task-root residue. This qualifies only that synthetic direct-engine mapping; it does not qualify DDEV, Act, a real plugin check, or the Docker daemon as hostile-host provenance.

## DDEV

Status: **blocked before execution by a missing runtime contract and adapter**.

Read-only inspection found an installed DDEV v1.25.2 launcher and an already-running Craft project. The current Craft recipe would execute in that shared project. Its web, database, Redis, router, SSH-agent, Mutagen, mounted workspace, and shared dependency state are adopter-owned resources rather than challenge-owned ephemeral resources. The current Craft evidence bridge binds only the host DDEV launcher bytes and argv. It does not bind or own the DDEV configuration closure, generated Compose model, Docker daemon, images, containers, networks, volumes, mounted candidate/dependencies, PHP/Composer toolchain, or descendant cleanup.

Running `ddev exec` against that project would therefore contradict the current runtime-v2 requirements for runner-owned resources, exact immutable inputs, network-none execution, and verified zero residue. No DDEV command, Composer check, project start/stop, or shared-container mutation was performed during this gate assessment.

A DDEV mechanics pilot requires a separate versioned adapter boundary before execution. At minimum it must:

- acquire and bind the exact DDEV launcher and its process-local configuration without inheriting user or project credentials;
- bind a complete sanitized DDEV/Compose configuration and immutable image/toolchain closure;
- use a unique runner-owned project and own every created container, network, volume, configuration, and synchronization resource;
- avoid the live Craft project, shared vendor state, router, SSH agent, global service state, and Mutagen state;
- define whether isolated internal service networking is admissible. The current runtime-v2 contract permits only network-none, so admitting a web/database network is a new versioned containment policy, not a pilot option;
- mount only exact committed candidate and dependency inputs under an explicit writable-output policy;
- journal intent before creation, enforce bounded output/time/resources, and prove stop/kill/wait/remove plus zero residue across pass, ordinary failure, timeout, interruption, and recovery;
- produce a real unchanged v1 evidence artifact and a separately signed external-runtime observation whose assertions can be verified offline.

Until that package and its injected adversarial suite pass, DDEV recipes remain inert profile data and host-launcher-only proposals. They are not runtime provenance.

## Act

Status: **blocked before execution by a separate transitive-runtime and acquisition boundary**.

The installed Act launcher reports version 0.2.89. The inspected Craft plugin wrapper binds only its own top-level file before invoking Act. The selected workflow uses externally sourced actions, a job container, a database service, system-package installation, Composer dependency installation, and npm installation. That execution requires multiple container/image/tool inputs, controlled acquisition or a fully retained offline cache, internal networking, writable package/cache/output state, and cleanup across Act and Docker descendants. None of those facts is represented by the current candidate-file commitment or direct-Docker single-container adapter.

An Act pilot requires its own versioned adapter or composition that binds the wrapper, workflow, referenced actions, Act launcher, Docker engine, job/service images, toolchains, dependency locks and acquired bytes, network/acquisition policy, secret-free environment, writable outputs, and all descendant resources. It must use isolated runner-owned state and prove zero residue without controlling the adopter's existing Docker or DDEV resources. A plain invocation of `scripts/act-quality-gates` cannot satisfy this gate.

## Plan tracking

- Direct Docker remains complete; no broader qualification was inferred from it.
- DDEV moved from “next pilot” to **explicitly blocked prerequisite implementation** after read-only live-topology inspection. It was not run, absorbed, or dropped.
- Act remains after DDEV in the requested sequence and is independently blocked by its own runtime/acquisition contract. It was not run, absorbed, or dropped.
- The prior DDEV and Act profile recipes remain unchanged and inert. No version-1 evidence meaning was reinterpreted.
