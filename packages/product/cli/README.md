# PCW for your project

Ask your agent **“Which areas need another check, and what changed? Keep this read-only.”**

PCW checks the scope of earlier reviews against recorded changes and live checkouts. Your agent needs the project and its review records. A new installation starts without a review history.

For a project without Node dependencies, use a separate verified PCW installation with `pcw status --target DIR`. Check that the selected checkout is covered. Manifest discovery is limited to direct npm and Composer declarations. Verify runtime dependencies separately. The optional [workflow guides](https://github.com/LindemannRock/pcw-workflows) help define review criteria.

## Install in a project

Use a supported Node.js LTS release with current security patches (minimum 22), npm with a version 3 package lock and `tar` for archive verification. Git snapshots require Git 2.29 or newer. Run the commands from your project root. If you're moving from the original v0.20.0 GitHub archive, follow the [package rename procedure](installation-contract.md#package-rename) first.

Download the CLI archive and `SHA256SUMS` from the same [GitHub release](https://github.com/LindemannRock/proof-carrying-workflows/releases). Verify the archive checksum, then put the archive in your project root. Use the release number without the leading `v` in the filename and package version. Replace any version placeholders before running the commands.

```sh
npm install --save-dev --save-exact "./lindemannrock-pcw-<version>.tgz"
```

Keep the archive in place for validation and reinstalls. If your exact version is available on npm, you can instead use `npm install --save-dev --save-exact "@lindemannrock/pcw@<version>"`. Registry installs need the cached archive for offline validation. If you clear the cache, run `npm ci` with registry access and the unchanged lockfile.

## First steps

Run these commands from the directory where you installed PCW. The examples use `npx pcw` to select the local command. If npm asks to download a package, cancel and check the installation.

| What you want to do | Command |
| --- | --- |
| Try the fictional shop without changing your project | `npx pcw demo` |
| Open the guided menu | `npx pcw` |
| Check certificates and project status | `npx pcw status` |
| Find an earlier review | `npx pcw resume` |
| Diagnose setup | `npx pcw doctor` |
| See commands or get help with one | `npx pcw help all` or `npx pcw help status` |
| See how to check stored reviews and live dependencies | `npx pcw help status advanced` |

For a new project, open the menu and choose **Set up PCW here**. If your team already uses PCW, check for its existing installation and history first. A fresh clone may need a [private connection](command-reference.md#connect-an-existing-suite).

## Reading the result

A connected suite compares the required reviews with their declared inputs. Each area can use one review as its certificate. Run `npx pcw status --details` to list all areas.

- **Recheck** means a recorded change affected the review. Check the named behavior again.
- **On hold** means the comparison has a blocker. Resolve it before relying on the result.
- **Unchecked** means the live comparison is missing.
- **Matched** means the compared inputs agree. Confirm the branch and what actually runs, including installed dependencies.

If no suite is connected, [connect existing records](command-reference.md#connect-an-existing-suite) or ask the review owner where they live. Local notes and review requests do not create suite certificates.

A reviewer can confirm that a test failed. Check the reported outcome before deciding to close a task.

## When you need more detail

- [Resume implementation work](command-reference.md#resume-implementation-work) or [continue a review](command-reference.md#continue-a-local-request)
- [Understand branches and handoffs](command-reference.md#branches-and-team-handoffs) or [recover private notes](command-reference.md#back-up-and-restore-implementation-notes)
- [Connect your own guides](command-reference.md#optional-project-guidance) or [check recorded claims](command-reference.md#check-recorded-claims)
- [Command reference](command-reference.md) and [upgrades and rollback](installation-contract.md#upgrade-and-rollback)

## Support

- **Issues**: [GitHub Issues](https://github.com/LindemannRock/proof-carrying-workflows/issues)
- **Email**: [support@lindemannrock.com](mailto:support@lindemannrock.com)
- **Security**: Follow the [security policy](https://github.com/LindemannRock/proof-carrying-workflows/blob/main/SECURITY.md) or email [security@lindemannrock.com](mailto:security@lindemannrock.com) privately.

Created by **Bilal Harry Lindemann** at [LindemannRock](https://lindemannrock.com). Copyright (c) 2026 LindemannRock. Licensed under the [MIT License](../../../LICENSE).
