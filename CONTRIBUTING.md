# Contributing to PCW

Use Node.js 22 or later and npm. CI uses Node.js 26.

Maintainers can push directly to `main`. External contributors can open a pull request. Run `npm run test:all` and `npm run release:check`. The first runs the workspace and offline package tests. The second checks the version records and exercises the packed distribution in a clean offline consumer.

Before pushing, merging or releasing, also run `./scripts/act-quality-gates` with Docker running and [Act](https://github.com/nektos/act) installed. It runs the CI quality job on Linux with Node 26, including package isolation and the distribution check. It does not run release automation. Check hosted CI after pushing.

## Interactive terminal bundle

The offline build uses a checked-in Clack bundle with upstream notices. The build tools are isolated in `scripts/terminal`; no prompt library is loaded by explicit automation commands. To reproduce the bundle, run `npm ci --prefix scripts/terminal --ignore-scripts` and then `node scripts/terminal/build.mjs --check`. Only refreshing dependencies requires registry access or a populated npm cache. Review the lockfile and licenses before updating. Regenerate with `node scripts/terminal/build.mjs` and commit the updated inputs and output together.

## Commits

A normal `npm ci` installs the hooks locally. Existing hooks and custom hook paths are preserved. Use `npm run hooks:install` to retry setup or call both scripts from your existing hooks. To skip installation, set `PCW_SKIP_HOOKS=1`.

Pre-commit checks staged whitespace, JSON, JavaScript module syntax and skill headers. Commit messages use a concrete lowercase action, up to 100 characters without a trailing period. Use a [listed scope](.githooks/commit-scopes) or omit it.

- **Product changes** include package source, the portable skill and bundled CLI guides. Use `feat` for a capability or `fix` for a correction. The other visible types are `perf`, `security` and `revert`. Review the actual version and changelog in Release Please. A visible type alone does not guarantee a release.
- **Tests only** use `test`. Contributor tooling alone uses `chore`, `ci` or `revert`. Use `docs` for standalone contributor guidance. When shipping changes with tests or documentation, classify the whole commit by its user impact.
- **Examples** include `fix(agents): correct the skill installation path` and `test(hooks): reject maintenance labels on shipped skills`.

During 0.x, discuss incompatible changes first and omit breaking markers. Git merge, revert and autosquash subjects pass through. The main scope is reserved for generated release titles. Hooks cannot infer intent from every diff. Check the staged changes and verify the expected release PR appears after pushing.

## Maintainer setup

1. Confirm that @bhlindemann has repository write access and can receive issue assignments. Enable private vulnerability reporting. Issue intake uses the form title prefix to classify reports and assigns unowned new issues.
2. CI runs on pushes to main and pull requests. The release job dispatches CI on the generated release branch.
3. Release Please uses GitHub's temporary `GITHUB_TOKEN` by default. Allow GitHub Actions to create pull requests in repository settings. Optionally configure `PCW_RELEASE_TOKEN` with contents, actions, issues and pull request write access if your workflow needs a separate bot identity or automatic downstream checks. Set `PCW_RELEASES_ENABLED` to `true` only when ready. The next push to main runs Release Please.
4. Review the generated changelog, manifest, root package version and lockfile. Run the gates above on the release PR's exact head before merging manually. If a bot-created PR needs approval, compare the dispatched CI commit to the PR head. Confirm any required hosted checks pass. Release Please creates the tag and GitHub release after merge. The archive job checks out that tag, verifies its version, and tests the exact archive before attaching it with SHA256SUMS.
5. Download both files and run `shasum -a 256 -c SHA256SUMS` in their directory. If an upload failed, inspect any existing assets first. The manual workflow accepts an existing stable tag and retries the asset job. Existing filenames are protected against overwrites. Reconcile partial uploads before retrying.

### Release versions

Release Please uses conventional commits to propose releases. Before publishing, verify that the release manifest, root package, lockfile and intended tag agree. Run `npm run release:check` to check the local release candidate.

The root package version drives the single downloadable product. Bundled workspace versions follow their own internal contracts. The release workflow distributes the CLI via GitHub assets. Only main is configured. Before opening a maintenance or prerelease line, exercise its manifest baseline, tag uniqueness, prerelease flags, PR checks, manual promotion and latest-release selection in an isolated sandbox. Extend CI, release routing and branch rules together.

### Manual npm publication preflight

Release Please still produces GitHub assets only. Do not publish the root or CLI workspace. Only the generated, bundled `@lindemannrock/pcw` archive is intended for npm, starting **after** v0.20.0. Keep the command name `pcw`.

The release workflow and local preflight both run `scripts/release/linux-release.mjs`. Docker must support linux/amd64 (including emulation on Apple Silicon). The script pins the same immutable Node 24 Bookworm image for both builds, independently of the Node 26 test matrix. Docker may pull it on first use. The builder receives the tagged Git tree on stdin, runs offline with networking disabled, and returns the exact compressed archive. Never substitute a native macOS archive or compare only unpacked files. Keep the image available while reproducing historical assets.

Run `PCW_LINUX_RELEASE_TEST=1 node --test tests/repository/npm-release.test.mjs` on a Docker host before changing the release builder. This exercises a disposable Git release and exact preflight replay. Normal tests and socket-free Act cover native packaging and negative checks without launching Docker. Update `packages/product/cli/scripts/distribution-files.json` explicitly when adding shipped sources or specifications. Package manifests and the generated profile and distribution metadata are handled separately.

1. Confirm the npm scope, publisher access, release contents and permission to distribute publicly. Check out the exact clean release tag. Run the gates above.
2. Download the GitHub release archive and SHA256SUMS outside the checkout. Get the archive's SHA-256 separately from GitHub asset metadata (hex only). Run `npm run release:npm-check -- vX.Y.Z /path/to/assets <sha256>`. This checks the local tag and tree, versions, first level-two changelog heading (including any prerelease ahead of the intended version), checksums and exact offline-tested rebuild. It does not authenticate GitHub or authorize publishing. If bytes differ, investigate the toolchain; do not substitute a new build.
3. In the assets directory, inspect `npm publish ./lindemannrock-pcw-X.Y.Z.tgz --dry-run --access public --tag next`. Stop for owner approval of this exact digest, registry and tag. The external preflight is not an npm hook; direct publication bypasses it.
4. Only after approval, repeat the preflight, confirm unchanged bytes and publish that same archive to the approved npm registry with public access and the `next` tag. Verify registry integrity and test exact installation, initialization, offline validation and a clean reinstall in an unrelated project. Promotion to latest requires separate approval.
