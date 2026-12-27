# Project-local installation contract

## Boundary

Installation version 2 binds one adopter project to one exact project-local `@lindemannrock/pcw` package, npm lock entry, installed distribution, compatibility catalog, and built-in profile. It replaces no version-1 record: existing workspace-checkout descriptors remain legacy adopter state until a separately authorized migration.

The supported package request is either:

- the exact installed semantic version; or
- a portable project-relative `file:` archive reference.

Ranges, tags, Git/HTTP sources, absolute file references, a globally resolved command, a sibling source checkout, missing lock integrity, symlinked inputs, and mismatched installed bytes reject. The first installation adapter is specifically npm package-lock version 3. Other package managers require separate versioned adapters rather than reinterpretation.

The package directory, its scope directory, and the project's `node_modules` must be real directories beneath the resolved project root. Initialization, validation, and update reject links at any of those boundaries before accepting the installation. npm's normal `node_modules/.bin/pcw` executable link remains supported.

## Distribution manifest

The packed CLI contains `distribution/manifest.json` with exact format `proof-carrying-workflows.distribution-manifest`, version `1`. It records:

- package name and version;
- the deterministic digest of every installed package file except the manifest and npm-generated nested `.bin` links;
- the compatibility catalog path and raw-byte digest; and
- every built-in profile ID, package-relative path, and canonical profile digest.

Initialization, validation, and update read the original compressed npm archive offline. A project-relative archive must remain available at its locked path. For a registry version, retain the tarball in the project's configured npm content cache (npm `_cacache/content-v2/sha512`). Each command checks a canonical base64 SHA-512 integrity of exactly 64 decoded bytes against the archive itself. It then uses the system `tar` command to read the single `package/distribution/manifest.json` member from those same verified bytes and compares it byte for byte with the installed manifest. Restore the exact archive or cache entry if unavailable. A different manifest, an invalid integrity, or an unreadable archive rejects the operation.

The content digest permits optional npm-generated symlinks directly under the CLI package's own `node_modules/.bin/`. The expected names are `pcw` (orchestrator), `pcw-evaluate` (kernel), and `pcw-git-capture` and `pcw-git-worktree-capture` (git-adapter). Each must point directly to its bundled package's declared executable by the expected relative path. Other entries there reject installation checks, including ordinary files, directories, and redirected links.

The project lockfile binds the npm archive integrity. The generated installation record binds both the manifest digest and its declared installed-content digest, so later validation distinguishes lock identity, manifest identity, installed bytes, catalog bytes, and profile bytes.

## Adopter record

`pcw installation init --project <root> --profile <id>` creates exactly:

- `.pcw/installation.json`; and
- `.pcw/profile.json`.

The strict installation record has exact format `proof-carrying-workflows.installation`, version `2`, with:

- installer ID/version and portable lockfile path;
- package name, version, portable request, lock integrity, distribution-manifest digest, and installed-content digest;
- package-relative catalog path and digest; and
- suite-relative profile path, ID, and digest.

No absolute path, package source URL, local cache path, timestamp, username, or environment value enters either record. Initialization preserves unrelated `.pcw/` entries, is idempotent only for the same exact identity, and refuses partial or contradictory existing state.

`pcw installation validate` recomputes every binding from the project dependency, lockfile, installed package, distribution manifest, catalog, and profile. It does not repair or update state.

## Package rename

Only the original GitHub v0.20.0 file installation of `@proof-carrying-workflows/cli` is supported as a predecessor. Repacked archives are different identities. The old name is never accepted for a new installation.

1. With the old CLI, run `npx pcw installation validate --project .`. Save its digest and back up package.json, package-lock.json, .pcw/installation.json, .pcw/profile.json and the original archive together. Pause concurrent changes.
2. Run `npm uninstall @proof-carrying-workflows/cli`. Follow the [installation guide](README.md#install-in-a-project) for the new exact distribution. Never install both commands side by side. The new CLI rejects the old name in dependency, dev, optional or peer declarations, root lock entries, and top-level node_modules, including unsaved installs. Check that the project-local pcw link resolves to the new CLI before updating.
3. Run the guarded update below using the saved digest, not init. Validate again. The profile must still match.
4. To roll back across the rename, restore the complete backed-up set together, run `npm ci`, then validate using the restored CLI and compare the original digest. Do not ask the old CLI to process the new package name.

## Upgrade and rollback

After the package manager installs a different exact PCW archive/version, the old durable installation record intentionally fails validation. Reconciliation requires:

```text
npx pcw installation update --project <root> --expected <previous-installation-digest>
```

Updates serialize through exclusive creation of the project-local `.pcw/.installation-update.lock` directory before reading the previous identity. A contender receives `installation.update-busy` while another updater holds the lock, or `installation.expected-mismatch` after the previous identity advances. Re-read the accepted record before retrying.

A normal exit releases the acquired lock. A killed process can leave the lock directory and its `.pcw/.installation.<pid>.tmp` file. Stop all updaters and confirm which entries the interrupted writer created before removing its temporary file and empty lock directory. Preserve any pre-existing file at either pathname. Check the durable installation record: replacement is atomic and may already have completed. Retry with the previous expected digest only if the previous record is still present.

The expected digest is a compare-and-swap boundary. The command validates the previous record and adopter profile, validates the newly installed package completely, rereads the previous record immediately before replacement, and atomically replaces only `installation.json`. A changed built-in profile rejects with `installation.profile-migration-required`; profile migration is a separate future contract.

Rollback uses the package manager to restore the prior exact dependency and then runs the same update command against the current accepted installation digest. PCW does not delete package-manager files, archives, user configuration, workflow records, or evidence stores.

## Authority and limits

Installation proves local identity consistency only. It does not prove registry provenance, source-commit provenance, publisher identity, license entitlement, latest-version status, vulnerability absence, adopter approval, workflow completion, claim currentness, or activation readiness. It grants no authority and performs no workflow migration or activation.

New builds bind an empty catalog at `distribution/catalog.json` to preserve the installation record format. Previous archives retain their original catalog binding. External guidance is outside the installed file set.
