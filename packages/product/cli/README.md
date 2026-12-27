# PCW for your project

Ask your agent **“Where did we leave off, what still holds, and what needs my decision? Please check without changing anything.”**

PCW can compare saved work with the current checkout. Your agent needs access to the project and its records. A new installation starts without a review history.

## Install in a project

Use a supported Node.js LTS release with current security patches (minimum 22), npm with a version 3 package lock and `tar` for archive verification. Git snapshots require Git 2.29 or newer. Run the commands from your project root. If you're moving from the original v0.20.0 GitHub archive, follow the [package rename procedure](installation-contract.md#package-rename) first.

Download the CLI archive and `SHA256SUMS` from the same [GitHub release](https://github.com/LindemannRock/proof-carrying-workflows/releases). Verify the archive checksum, then put the archive in your project root. If reading from source, replace `<version>` with the release number without the leading `v`.

```sh
npm install --save-dev --save-exact ./lindemannrock-pcw-<version>.tgz
```

Keep the archive in place for validation and reinstalls. If your exact version is available on npm, you can instead use `npm install --save-dev --save-exact @lindemannrock/pcw@<version>`. Registry installs need the cached archive for offline validation. If you clear the cache, run `npm ci` with registry access and the unchanged lockfile.

## First steps

Run these commands from the directory where you installed PCW. The examples use `npx pcw` to select the local command. If npm asks to download a package, cancel and check the installation.

| What you want to do | Command |
| --- | --- |
| Try the fictional shop without changing your project | `npx pcw demo` |
| Open the guided menu | `npx pcw` |
| Check project status and saved work | `npx pcw status` |
| Find an earlier review | `npx pcw resume` |
| Diagnose setup | `npx pcw doctor` |
| See commands or get help with one | `npx pcw help` or `npx pcw help work` |

For a new project, open the menu and choose **Set up PCW here**. If your team already uses PCW, check for its existing installation and history first. A fresh clone may need a [private connection](command-reference.md#connect-an-existing-suite).

## Reading the result

**Matched** means the compared inputs agree. Check which files, branch and revision the result covers. **On hold** means PCW needs more information or a problem needs attention. **Unchecked** means the relevant comparison hasn't run.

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
