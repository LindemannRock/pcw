# Contributing to PCW

Use Node.js 22 or later and npm. CI uses Node.js 26. Run `npm ci` in a contributor checkout. The root prepare script sets the local Git hooks path to `.githooks` when no hooks path is configured. Set `PCW_SKIP_HOOKS=1` to skip setup or run `npm run hooks:install` later. With custom hooks, call the two scripts from your existing hooks.

Contributors should open a pull request into main. Maintainers may push directly where repository policy permits. Run `npm run test:all` and `npm run release:check`. The first runs the workspace and offline package tests. The second checks the version records and exercises the packed distribution in a clean offline consumer.

Before pushing, merging or releasing, also run `./scripts/act-quality-gates` with Docker running and [Act](https://github.com/nektos/act) installed. It runs the CI quality job on Linux with Node 26, including package isolation and the distribution check. It does not run release automation. Check hosted CI after pushing.

## Commits

The pre-commit hook checks staged whitespace. The commit-msg hook expects a concrete action starting with a lowercase letter and a subject of at most 100 characters with no trailing period. Use a [listed scope](.githooks/commit-scopes) or omit the scope. Examples include `fix(cli): preserve the prior installation on failure` and `test(store): cover dependency invalidation`. The generated title `chore(main): release X.Y.Z` is the only exception for the main scope.

Use `test` for test-only changes, including tests under scripts. Otherwise use `chore` when all staged files are under .githooks, .github, .vscode or scripts. Merge commits, Git-generated reverts and autosquash messages (`fixup!`, `squash!`, `amend!`) pass through. During 0.x, discuss incompatible changes with the maintainer before implementation and omit breaking markers. The hook checks the staged root package version.

Release notes group feat, fix, security, perf and revert. Use docs, style, chore, refactor, test, build or ci for internal work. Review the release PR for the expected version and changelog.

## Maintainer setup

1. Confirm that @bhlindemann has repository write access and can receive issue assignments. Enable private vulnerability reporting. Issue intake uses the form title prefix to classify reports and assigns unowned new issues.
2. Branch protection is optional. To enforce pull requests and CI, review the example [main ruleset](.github/main-ruleset.json) and confirm the check name before importing it.
3. Release Please uses GitHub's temporary `GITHUB_TOKEN` by default. Allow GitHub Actions to create pull requests in repository settings. Optionally configure `PCW_RELEASE_TOKEN` with contents, issues and pull request write access if your workflow needs a separate bot identity or automatic downstream checks. Set `PCW_RELEASES_ENABLED` to `true` only when ready. The next push to main runs Release Please.
4. Review the generated changelog, manifest, root package version and lockfile. Run the gates above on the release PR's exact head before merging manually. A bot-created PR may not trigger CI automatically. Confirm any required hosted checks pass. Release Please creates the tag and GitHub release after merge. The archive job checks out that tag, verifies its version, and tests the exact archive before attaching it with SHA256SUMS.
5. Download both files and run `shasum -a 256 -c SHA256SUMS` in their directory. If an upload failed, inspect any existing assets first. The manual workflow accepts an existing stable tag and retries the asset job. Existing filenames are protected against overwrites. Reconcile partial uploads before retrying.

### First release

The initial package and lockfile use development version 0.1.0. The manifest uses 0.0.0 to indicate no previous release. Neither is a historical tag. Run `npm run release:check` without a tag during bootstrap. Tagged builds require a nonzero manifest matching the package and lockfile.

Keep the tooling commit free of version requests. Once the owner selects a version, preserve a one-time `Release-As: X.Y.Z` footer in a dedicated conventional commit reaching main. Verify that Release Please creates CHANGELOG.md, omits comparisons to any nonexistent release in both the changelog and release notes, and sets the manifest, package and lockfile to the requested version. Subsequent releases use conventional commits.

The root package version drives the single downloadable product. Bundled workspace versions follow their own internal contracts. The release workflow distributes the CLI via GitHub assets. Only main is configured. Before opening a maintenance or prerelease line, exercise its manifest baseline, tag uniqueness, prerelease flags, PR checks, manual promotion and latest-release selection in an isolated sandbox. Extend CI, release routing and branch rules together.
