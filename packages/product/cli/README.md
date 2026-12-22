# PCW standalone CLI package

This package is the single-install distribution surface for the current `pcw` command. Its npm archive bundles the orchestrator and that package's complete runtime dependency closure plus the portable workflow catalog and built-in generic profile, so an empty consumer can install one archive offline and invoke `pcw` without access to this monorepo or an npm registry.

The installed command can initialize and validate a project-local version-2 installation record against the exact npm package-lock entry, archive integrity, installed distribution bytes, workflow catalog, and selected built-in profile. It also validates profiles, captures a target snapshot for external authority preparation, and manages or verifies the version-1 local run lifecycle. Installation validation does not grant workflow authority, approve adoption, activate PCW, or claim registry publication.

The distribution is `@lindemannrock/pcw`; the command stays `pcw`. If your exact release is available on npm, install with `npm install --save-dev --save-exact @lindemannrock/pcw@<version>` instead of installing the archive below. Keep the npm cache available for offline validation. If cleared, use `npm ci` with registry access and the unchanged lockfile to restore it.

Upgrading from the original v0.20.0 GitHub archive? Follow the [package rename procedure](installation-contract.md#package-rename) before changing dependencies.

Place the downloaded archive in your project root. Replace `<version>` with the downloaded version (without the tag's leading `v`) if reading from source. Keep the archive for subsequent installations and validation.

```sh
npm install --save-dev --save-exact ./lindemannrock-pcw-<version>.tgz
npx pcw installation init --project . --profile generic-repository
npx pcw installation validate --project .
```

The command must resolve from that project's `node_modules`, and the package request must be either the exact installed version or a portable relative `file:` archive reference. Semver ranges, mutable tags, Git/HTTP requests, global commands, missing lock integrity, source overlays, and mismatched installed bytes stop closed. The generated `.pcw/installation.json` contains no absolute path.

After explicitly installing a different exact package identity, reconcile the durable record against the previously accepted installation digest:

```sh
npx pcw installation update --project . --expected sha256:<previous-installation-digest>
```

The update is compare-and-swap guarded and changes only `installation.json`. A profile-byte change requires a separate future profile migration instead of being silently accepted. Rolling the package dependency back and running the same command against the current digest restores the earlier installation identity.

Build it with `npm run build:standalone -- --output /absolute/output/directory`. Repository validation builds the archive, installs only that archive as an exact dependency of a new offline consumer, initializes and revalidates its installation, performs a complete externally authorized run lifecycle through the installed command, checks negative identity boundaries and the bundled dependency closure, and deletes the artifact, store, and consumer.
