# PCW standalone CLI package

This package is the single-install distribution surface for the current `pcw` command. Its npm archive bundles the orchestrator and that package's complete runtime dependency closure, so an empty consumer can install one archive offline and invoke `pcw` without access to this monorepo or an npm registry.

The current command surface validates profiles and manages or verifies the version-1 local run lifecycle. Packaging does not make unimplemented workflow orchestration, suite-store commands, runtime adapters, installation profiles, licensing, registry publication, or product release readiness appear complete. Those capabilities remain separate libraries until their command contracts are explicitly added.

Build it with `npm run build:standalone -- --output /absolute/output/directory`. The repository validation builds the archive, installs only that archive into a new offline consumer, validates a real profile through the installed command, checks the bundled dependency closure, and deletes the artifact and consumer.
