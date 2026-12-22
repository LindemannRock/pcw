# PCW standalone CLI package

Created by **Bilal Harry Lindemann** at [LindemannRock](https://lindemannrock.com). Copyright (c) 2026 LindemannRock. Licensed under the [MIT License](../../../LICENSE).

Use `pcw` to capture a Git snapshot, record an authorized run and check the result of a separate review. The CLI bundles a generic repository profile and four workflow guides. It doesn't run those guides automatically or grant approval to change a project.

## Install in a project

Use Node.js 22 or newer, npm with a version 3 package lock and `tar` for archive verification. Git snapshots require Git 2.29 or newer. Run the commands from your project root. If you're moving from the original v0.20.0 GitHub archive, follow the [package rename procedure](installation-contract.md#package-rename) first.

Download the CLI archive and `SHA256SUMS` from the same [GitHub release](https://github.com/LindemannRock/proof-carrying-workflows/releases). Verify the archive checksum, then put the archive in your project root. If reading from source, replace `<version>` with the release number without the leading `v`.

```sh
npm install --save-dev --save-exact ./lindemannrock-pcw-<version>.tgz
```

Keep the archive in place for validation and reinstalls. If your exact version is available on npm, you can instead use `npm install --save-dev --save-exact @lindemannrock/pcw@<version>`. Registry installs need the cached archive for offline validation. If you clear the cache, run `npm ci` with registry access and the unchanged lockfile.

## Verify the installation

```sh
npx pcw installation init --project . --profile generic-repository
npx pcw installation validate --project .
```

Initialization records the installation in `.pcw/installation.json`. Validation checks the project-local package against the lockfile, archive, installed files, workflow catalog and profile. A valid installation does not certify your project or activate a workflow.

## Change versions

Save the current installation digest before changing the dependency. Install the exact new version, then provide the previous digest to reconcile the record:

```sh
npx pcw installation update --project . --expected sha256:<previous-installation-digest>
```

The update changes only the installation record. A changed profile requires separate migration. See the [installation contract](installation-contract.md#upgrade-and-rollback) for rollback and recovery.

## Support

- **Issues**: [GitHub Issues](https://github.com/LindemannRock/proof-carrying-workflows/issues)
- **Email**: [support@lindemannrock.com](mailto:support@lindemannrock.com)
- **Security**: Follow the [security policy](https://github.com/LindemannRock/proof-carrying-workflows/blob/main/SECURITY.md) or email [security@lindemannrock.com](mailto:security@lindemannrock.com) privately.
