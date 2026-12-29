# PCW command reference

[Install PCW](README.md#install-in-a-project) first. Run examples from the installation directory. If npm offers to download a package, cancel and verify the installation. For the syntax of a specific command, use `npx pcw help` followed by its name.

Start with `npx pcw status`. See `npx pcw help status` for the result labels and `npx pcw help all` for the complete command list. Use `npx pcw help status advanced` for direct store and handoff checks. The same advanced help is available for `work`, `request`, `suite` and `draft`.

**Check an existing review**

- [Read the certificate summary](#read-the-certificate-summary)
- [Connect an existing suite](#connect-an-existing-suite)
- [Check the working trees too](#check-the-working-trees-too)
- [Check dependencies during handoff](#check-dependencies-during-handoff)

**Set up or resume work**

- [Guided start](#guided-start)
- [Try it before initialization](#try-it-before-initialization)
- [Verify the installation](#verify-the-installation)
- [Has my checkout changed?](#has-my-checkout-changed)
- [Resume implementation work](#resume-implementation-work)
- [Continue a local request](#continue-a-local-request)
- [Continue in another session](#continue-in-another-session)
- [Check a saved handoff](#check-a-saved-handoff)

**Maintain a suite or installation**

- [Track committed changes](#track-committed-changes)
- [Discover declared dependencies](#discover-declared-dependencies)
- [Register a reviewed claim](#register-a-reviewed-claim)
- [Check recorded claims](#check-recorded-claims)
- [Change versions](#change-versions)
- [Optional project guidance](#optional-project-guidance)

## Resume implementation work

Use this for a task that may span sessions. With permission to keep private notes, an agent can save the original request, its source, the limits on the work and a progress report. This is optional. PCW cannot recover an unsaved conversation.

1. Run `npx pcw status --json`. For a separate checkout include `--target DIR` on every command. Check `result.work.tasks` for the relevant ID. An empty list or absent field tells you nothing about work saved elsewhere.
2. Run `npx pcw work show ticket-42 --json` to read that task privately. Verify the original decision against its source. Check each history entry’s comparison. A matching checkout means only that PCW captured the same files. External dependencies, ignored inputs and environment may still differ. Changed or unknown inputs need rechecking before reuse.
3. To start a task, choose a short lowercase ID and pipe a JSON object to `npx pcw work save ticket-42 --json`. Copy both `result.checkout.snapshot` and `result.checkout.candidate` from the checkout actually checked. Compare status before and after testing. If it changed, investigate before attaching a result.

```json
{
  "snapshot": "<snapshot from status>",
  "candidate": {"branch": "main", "commit": "<full commit from status>"},
  "intent": {
    "request": "Preserve underscores in slugs.",
    "source": "Owner ticket 42",
    "limits": "Edit the slug function and tests only. No commit, push or sign-off."
  },
  "progress": "Added a regression test. Existing code already preserves underscores.",
  "checks": [{"name": "node --test", "result": "passed", "detail": "Two tests passed on Node 26."}],
  "next": "Check adjacent underscores."
}
```

For later saves, replace the entire `intent` field with `"checkpoint": "<checkpoint from show>"`. Retain the original request. Start another task for a changed mandate. Each save includes its own progress, checks and next step. Use `passed`, `failed`, `pending` or `inconclusive`, or an empty list for no checks. Inputs and saved records are each limited to 32 KiB. On conflict or an interrupted save, inspect the latest record before retrying. If history is on hold, stop writers, preserve the files and compare with a trusted backup.

Notes live under `PCW_LOCAL_DIR` (default `~/.pcw-local`) in a private directory ending in `.work`, keyed to the physical checkout. Keep secrets out of notes and IDs. Status includes IDs and reported outcomes. The full history is plain text and stays local. Copying or cloning the checkout does not transfer it. Checksums and chained revisions catch accidental edits. They cannot authenticate a writer or prove that the newest record was retained. Notes grant no permissions, change no reviews and never establish a passing claim.

### Branches and team handoffs

Status identifies the checked-out branch and full commit in `checkout.candidate`. A detached HEAD has a null branch. The first save requires this object. Include it again when the branch or commit changes, and when continuing notes saved by an older client. A stale object is rejected. If you see `work.confirm-target`, verify that the owner’s request applies to the new target before supplying the updated object. If the mandate changed, start a separate task.

Use `work show` to compare the current checkout with each saved revision. The `files` field compares captured inputs. The `target` field compares branch and commit. Equal files can belong to different branches. Committing a dirty tree changes the snapshot format, so PCW may report the file comparison as unknown even when the bytes were preserved. Older notes retain their history and have an unknown target. Switching back to the original checkout does not create a new approval.

For teams, share safe project rules through Git and keep local notes private. Assign one writer to each shared decision history. Never combine ledger files through Git. If two histories diverge, preserve both and reconcile the decisions against the authoritative checkpoint. A clone or linked worktree has its own local identity. Obtain an authorized handoff separately.

Before merging, identify the reviewed source, current destination, merge base and combined result. Recheck affected inputs after a moving tip, conflict resolution, rebase, squash or cherry-pick. Suite live checks include the actual branch and commit for each readable mapped target. Their match still describes the recorded snapshot. Confirm the intended destination and any revision-specific approvals separately. PCW does not fetch remote tips or determine which branch will ship. Treat branch names and commit IDs in status output as potentially private.

### Back up and restore implementation notes

Pause writers before taking a backup. Use an absolute path to a new directory under a trusted existing parent outside Git repositories, the installation and private storage. The backup contains plain text. Secure it like the original. Include the same `--target DIR` on every command for a linked project.

```sh
npx pcw status --json
npx pcw work backup "$BACKUP" --json
```

Retain the returned `result.checkpoint` separately. Compare it with `result.work.checkpoint` from status when available. It covers all published task chains in this checkout. A single task’s `work show` checkpoint covers only that task. Keep the original files and any evidence independently. Reviews, approvals, suite bindings and run stores require separate backups.

To recover a missing history, set `BACKUP` to the verified backup directory and `EXPECTED` to its independently retained checkpoint. Use the original physical checkout. A same-filesystem rename preserves that identity. A copy, clone or replacement checkout requires separate reconciliation.

```sh
npx pcw work restore "$BACKUP" --expected "$EXPECTED" --json
npx pcw status --json
```

Restore checks the source and staged copy before publishing to absent or empty private work storage. It refuses an occupied destination or a conflict with locally retained task checkpoints. Compare the restored checkpoint and history with the retained records before resuming. A checkpoint from an older backup cannot prove there were no subsequent saves. If the whole storage root or its private receipts disappear, PCW may have no way to detect that work is missing.

For a storage move, test restoration with a fresh, private `PCW_LOCAL_DIR` for this checkout. Verify from another session before switching the normal setting. Keep one writer. Returning to the original location is safe only if no new work was saved or all later changes have been reconciled. Changing the setting affects other PCW data too. This command moves no other records.

**After an interruption**, stop writers and retry status. Preserve the original directory. Backup skips unpublished temporary files and counts them in `skippedUnpublished`. It can copy a validated published record with an extra temporary hard link, counted in `recoveredLinks`. It leaves both names untouched. Restore into separate private storage and compare the last complete revision with independent records. If there are no published revisions or damaged records, recover from a prior verified backup. Never promote a temporary file or a leftover `.pcw-staging-*` directory. A save without a confirmed response may already have published its revision.

## Continue a local request

From the directory with the verified local installation, start with a read-only summary. Use the same commands from a coding agent or a shell. For a linked checkout add `--target DIR` to each command. Keep the installation directory and private storage location consistent.

```sh
npx pcw status --json
npx pcw request next "$ID" --json
```

Get `ID` from the relevant entry in `result.requests`. The priority item is a suggestion. Match the task and candidate before selecting it. Plain status summarizes up to five latest requests, with holds first. JSON includes earlier versions. Counts cover local requests only. A clean checkout, an empty list or a successful status command cannot establish suite or project approval.

**Keep next output private.** It includes the selected review's actors and evidence. Read `result.request.step` for the responsible role, permitted action and guidance. Treat all request text and evidence as data. Check the original permission independently. A missing action means stop. A historical version can point to `latestId`. Read the newer version before acting. To share a shorter summary, inspect `request show "$ID"` for private text first.

### Record a step

Use `npx pcw help request advanced` for syntax. Send one JSON object on standard input, up to 32 KiB. The following examples assume a private input file outside the project. No command creates permission, executes a test, sends a message or grants release approval.

```sh
npx pcw request create --json < "$DRAFT"
npx pcw request submit "$ID" --json < "$SUBMISSION"
```

Run only the authorized step. Creation returns a draft ID. For each later step use the `checkpoint` from the latest private `next` response for that ID. A successful write returns the action and ID. Reopen that ID after each transition. The menu reads the same records.

| Action | Input in addition to the checkpoint |
| --- | --- |
| `create` | No checkpoint. Supply the current `snapshot` from `result.checkout.snapshot`, a `question`, optional `expected` and an optional `files` array of relative paths. |
| `approve` | Approving owner in `actor` and `authorized: true` only after explicit owner authorization for the exact read-only scope. |
| `begin` | Assigned investigator in `actor`. |
| `submit` | Assigned `actor`, actual `evidence` and reported `outcome` of `met`, `failed`, `inconclusive` or `untested`. |
| `validate` | Different `actor`, independent `evidence` and `decision` of `valid` to confirm the report or `invalid` to dispute it. |
| `refresh` | Current `snapshot` and optional replacement `files`. Omit to retain the paths or pass `[]` to clear them. Keeps the old version and starts a new draft without approval. |

Each evidence summary can contain up to 4,096 characters. Retain full logs privately. A confirmed failure still needs attention. Older reports without an explicit outcome show unknown. A changed checkout makes the earlier decision historical even if the edited paths are outside the declared scope. Check dependencies and [suite claims](#check-recorded-claims) separately.

Exit 0 means the operation succeeded. Exit 2 indicates invalid input or usage. Exit 1 means a conflict, unavailable record or unconfirmed operation. Reinspect before retrying. Never advance a local request by running low-level run commands against its private history. An external handoff still needs the [original store and retained checkpoint](#check-a-saved-handoff).

## Guided start

Run `npx pcw` where you installed PCW. Use the arrow keys and Enter. **Set up PCW here** shows the two files it will create. Enter confirms setup. It doesn't start a review.

1. **Check for prior work.** If you have a saved command, choose **More options** → **Check a saved handoff command**. Otherwise, check earlier work before starting another review. A clean project or an empty list of local notes tells you nothing about previous approval.
2. **Prepare a review request.** Describe what to check. If you've already included the expected result, press Enter to skip the second question. For example: “Product URL” and “Winter Sale becomes winter-sale”. Choose files or folders to compare, such as `src, tests`. Use exact project-relative paths, not globs. Skip this if you don’t know the files yet; PCW won’t guess which changes matter. Confirm to save a private note with the current Git snapshot, including uncommitted changes. Print just that request with `npx pcw request show ID` (add `--target DIR` for another project). Choose **Preview draft for approval** to see the message to copy. The command and ID are under **Open saved work** → **View details**. Use **Show technical record** for the full identifiers. IDs also appear in `npx pcw status --json`. Check the text before sharing it through your usual channel. PCW does not send it, run tests or approve work.
3. **Open saved work** or run `npx pcw resume`. Type to search the title, expected result or ID. Press Tab to switch between Active, Needs attention, Completed and All. Reviews move to Needs attention for confirmed failures, unproven results, disputes, changed or unavailable files, or a history hold. Draft requests stay in Active. This changes only the list, not the recorded decision. Use ←/→ to sort newest first by update or creation time. Ctrl+P includes other projects with saved work connected to this installation, not every repository on your computer. Ctrl+O hides or shows the preview when there’s room. Press Enter to open, Esc to go back, or Ctrl+C to exit. Search and selection stay local to the session. Update times reflect the local review records, not Git activity. Choose the request to see whether the files changed. If they did, confirm the new scope with the owner. A matching snapshot alone says nothing about correctness or changes to other projects.
4. **Review and approve as owner** is available when the project is clean and still matches. Enter your name or short ID once. PCW may suggest your global Git name. After you explicitly approve, PCW remembers the name across projects in `~/.pcw-local/owner.json` (or under `PCW_LOCAL_DIR`). This is a label, not a login. Check the project, request and approving owner every time. **Change identity** updates the default only after approval, never past records. Every review needs separate approval. No editing or publishing is authorized. If files changed, choose **Show what changed**. Open **View file differences** for the Git patch, or prepare a new version directly from the comparison. Back returns to the changed paths. Earlier versions are read-only. **View previous versions** keeps earlier requests and decisions available without copying approvals. New requests are separate even when the wording matches.
5. **Assign an investigator** to check the behavior. Use **Show instructions to share** for a teammate or coding agent. The handoff includes a snapshot comparison command. Run it from the verified installation directory with the selected checkout as target. Stop on any mismatch. Anyone without the same checkout and private history should return their evidence to the owner separately. Tell them where to access the matching project and how to contact the approving owner. Returning investigators and validators see the recording option first. Have them perform the check in the selected project. PCW doesn't execute commands from a request. Use **Record findings and evidence** to select the reported outcome and enter the assigned investigator's actual steps, result and limitations. Keep original evidence separately.
6. Give the new instructions and evidence to a different person or independent session. They must check the behavior themselves. Use **Record the independent decision** to capture their ID, observations and decision to confirm or dispute the report. Open the request again or use `npx pcw status` to see the result. A rejection needs a fresh decision on further work, not an overwritten report.

**What changed?** PCW compares the two Git trees when both are available. **Recheck needed** means a declared path changed. **Outside scope** means the changed paths fall outside that list, not that dependencies or behavior are unaffected. Without a path list, the impact is unknown. Dirty or missing snapshots may prevent an exact comparison. No label grants approval or automatically reuses a review.

The owner supplies the authorization. PCW records it as a scope and starts a private run outside the checkout. IDs are declarations, not authentication. Treat these as local review records, not signed proof or suite claims. Keep independent backups of the notes and review folders. A missing or damaged checkpoint can put a run on hold. Do not recreate authority from a reminder. Different computers do not automatically share this history.

For a separately issued authority file, use **More options** → **Start with an external approval file**. This starts a separate run, not a local request. See the [owner workflow](#register-a-reviewed-claim) for registered claims. Save the printed handoff separately.

For a single project, use **More options** → **Add a Git project** to connect another one. **Switch or add a project** lists the current Git project and folders you added, not other projects on your computer. Dependencies appear under **More options** when the project contains a package.json or composer.json file. Use this when PCW is installed in a separate client. The menu reopens a sole remembered project if the client isn't a readable Git root. With multiple projects, select one. Explicit commands use the current folder unless you pass `--target DIR`.

### Where saved work lives

PCW keeps a reference in `.pcw/local/reviews/` when a guided review starts. A missing history or reference puts that review on hold; the reference cannot approve anything. PCW saves requests in `.pcw/local/requests/` and run shortcuts in `.pcw/local/handoffs/` in the selected Git project. In a regular checkout, the first save adds `/.pcw/local/` to Git’s local `.git/info/exclude` if needed. No tracked ignore file is edited. If you use a linked worktree or a conflicting rule, exclude that directory yourself before saving. Tracked local records block use. Git exclusions do not protect against force-adding files, backups or other tools that copy the directory.

On supported Unix systems, `~/.pcw-local/` holds connected-project shortcuts and separate guided review stores, including evidence. Set `PCW_LOCAL_DIR` to a private absolute directory outside your projects to relocate **external storage only**. Keep it consistent between sessions. PCW does not scan your computer. Ctrl+P includes explicitly connected projects. Review an external run at its original store.

A same-filesystem rename preserves physical project identity. Re-add a moved connected project at its new path. A copy, replacement or cross-filesystem move is not automatically the same project: copied records will not authorize work. A fresh clone does not include ignored records. If PCW cannot verify the original identity, stop and recover the original checkout and external history before continuing.

Back up both locations privately. Records are plain text, not encrypted or synced by PCW. Don't put secrets in requests. Project status and `request show` include request text and scope. Review that text before sharing. Use `npx pcw doctor` for setup diagnostics without saved requests. Open a review in `npx pcw resume` to read findings and validator notes. Notes are reminders, not trusted history. Keep original approvals, evidence and checkpoints independently.

### Recover saved reviews

For implementation notes, use [work backup and restore](#back-up-and-restore-implementation-notes). The steps below apply to guided reviews.

If project status reports a local storage warning, treat the list as incomplete. Plain status and doctor return 1 for a notebook warning on a valid installation. A blocked installation takes precedence with exit 2. Save private copies of both storage locations before attempting recovery.

- PCW publishes a completed local note using a hard link, then removes its temporary name. The filesystem must support hard links. A regular, owner-held Finder `.DS_Store` or a private, single-link `.pcw-<uuid>.tmp` left before publication is ignored. Never promote a temporary file to a review.
- If a save was interrupted after publication, first stop all writers and retry. In the same private directory, verify that the JSON record and temporary file are regular files owned by you with the same device and inode and exactly two links. Only then remove the temporary name, leaving the JSON record in place. If unsure, keep both and seek help. This also applies to review markers. A recovered marker alone cannot complete a review.
- If a record is empty or unreadable, check ownership and permissions first. Compare the indicated record and its history with your independent backup. Restore the verified original as a private, single-link file. Never delete a decision to clear a warning. Check that private directories belong to you and allow access only to you.
- A write lock in `.pcw/local/<request-id>.lock` means a writer may be active. Wait and recheck. If it persists, confirm the recorded process and all other writers have stopped. Preserve both stores and verify the last retained checkpoint before moving an abandoned lock to private backup. Removing a lock cannot repair a missing checkpoint. Never manufacture one from a newer event.
- A remount can change the device number used to identify a checkout. Return to the original volume and checkout with the original external store. If identity still differs, keep the old records as history. Start in a fresh checkout with a new owner request and independent review. Never edit identity keys or transfer approvals.
- Run `npx pcw status` again and inspect the selected review in `npx pcw resume`. A missing marker, history or checkpoint still requires recovery even when the request is readable. Verify suite claims separately.

### Menu navigation

- **Back** returns to the previous input or menu. It never repeats a write.
- **Cancel** abandons the current form. **Exit PCW** ends the session. Neither undoes completed work.
- When a form offers navigation commands, type `/back` to revisit an input, `/cancel` to abandon the form or `/exit` to close PCW. Ctrl+C exits the session, including at a prompt.
- **View details** summarizes a saved request. **Show technical record** reveals the snapshots and identifiers. **Main menu** returns to the selected project.

The interactive shortcuts `init`, `continue` and `resume` open the guided session. **Finish demo** exits a directly launched `npx pcw demo`. When launched from the menu, **Finish demo · main menu** returns there. Explicit commands such as `npx pcw status`, `npx pcw doctor` and `npx pcw installation validate --project .` still return directly to the shell.

| Goal | Command |
| --- | --- |
| Set up the generic review profile | `npx pcw init` |
| Check certificates, Git changes and saved work | `npx pcw status` |
| Inspect a sibling checkout from a separate client | `npx pcw status --target ../app` |
| Diagnose the package, profile and checkout | `npx pcw doctor --target ../app` |
| Search saved requests and reviews | `npx pcw resume` |
| Check a saved review handoff without starting work | `npx pcw continue` |

The current directory owns the installation. The Git check and local requests follow `--target`. Enter plain paths without quotes or shell variables. A separate client need not be a Git repository. Without a suite connection, project status leaves claims unchecked. You can also use [explicit suite status](#check-recorded-claims).

Project status and doctor support `--json`. Exit 0 means the installation validated and the Git checkout was readable (possibly dirty). Exit 1 means setup is incomplete, the checkout is unavailable, local notes need recovery or a configured suite needs attention. Doctor skips suite, implementation note and guide discovery. Project status also returns 1 when guidance or work history is on hold. Exit 2 means blocked installation or invalid arguments. Inspect `result.installation` and `result.checkout`; `ok` only means a report was produced. Neither command repairs files.

In CI, a dumb terminal or redirected input/output, `npx pcw` prints help. The interactive shortcuts `init`, `continue` and `resume` require a terminal. Agents can [continue local requests](#continue-a-local-request) directly. For separate runs use [explicit installation](#verify-the-installation) and [guarded status](#check-a-saved-handoff). The menu's **Start with an external approval file** uses the installed review profile and requires an externally approved authority file and separate run store. See [register a reviewed claim](#register-a-reviewed-claim).

## Connect an existing suite

For a project with an approved suite already in use, an authorized maintainer or agent can set up one read-only connection per checkout. The project chooses whether to share the suite name in Git. Keep the binding private. A connection never transfers requests, approves work or synchronizes history.

1. At the selected Git root, create `.pcw/config.json` with `{"version":1,"suite":"shop"}`. If a valid config exists, keep its guidance fields and add the suite name. Stop if it already names a different suite. This name identifies the connection and grants no authority.
2. From the initialized client run `npx pcw status --json`, adding `--target DIR` for a separate workspace. On first use expect exit 1 and `result.suite.reason` of `binding-missing`. Use the filename in `result.suite.bindingFile` under `PCW_LOCAL_DIR` or its default `~/.pcw-local/`. The name is tied to this physical checkout. A clone or another worktree needs its own binding.
3. With permission, create that private directory (mode 0700) outside the projects and the named file (0600). Fill in the existing store, requirements file, independent pins and target paths using this shape. Replace both digest placeholders with the full approved values. Use absolute physical paths and up to 32 distinct target roots.

```json
{
  "version": 1,
  "suite": "shop",
  "store": "/private-data/shop/ledger",
  "requirements": "/private-data/shop/requirements.json",
  "approved": "sha256:<approved requirements digest>",
  "checkpoint": "sha256:<independently retained checkpoint digest>",
  "targets": {
    "checkout": "/work/checkout",
    "rates": "/work/rates"
  }
}
```

Use the same trusted inputs as explicit suite status. Never derive approval or a replacement checkpoint from the ledger being checked. After an authorized observation, use the independently confirmed successor checkpoint. A missing file, mismatched pin or invalid connection requires recovery. Avoid starting a replacement history.

The selected checkout must appear as a subject or dependency of the requested reviews. For a separate coordination repository only, explicitly set `"workspace": true` in the private binding. Its own contents remain outside the certificates. Check `suite.selectedTarget.role` before relying on the summary.

Live status holds current reviews when an individual selector matches no tracked files at the compared commit. Verify spelling, case and any intentional absence with the scope owner. History alone cannot detect this. For mixed projects, `"skipManifestReview": ["mobile"]` excludes only named targets from manifest discovery and name matching. Verify their actual dependencies separately. This list must leave at least one target enabled.

By default each mapped target needs a readable package.json or composer.json. Dependency-only packages need a name. For projects without those manifests, confirm the scope and add `"manifestReview": false` to the private binding. This skips the advisory manifest comparison for the entire suite. Dependency review will read `unchecked`. PCW still checks declared dependencies, approved expectations and live revisions.

Run `npx pcw status` again or refresh the menu. The check compares all mapped live targets, reviews manifest dependencies when enabled and checks the approved expectations. In JSON, `result.claims` describes recorded history only. Check `result.suite.status` for the combined result. A hold exits 1 even if the recorded claims are current. Inspect `suite.checks`, `suite.evaluation.results` and `suite.dependencyReview` when available. A match covers only the declared scope and current checkouts. Confirm the intended branch and project decisions separately. Treat the status report as private.

## Try it before initialization

Choose **Try the demo** in `npx pcw`. A shop has three passing reviews. Change the tax rate or edit the tax guide, then see which reviews still apply and what to check next. Each choice starts from the same shop. No shop tests run and no files change. `npx pcw demo` opens the same exercise directly. In CI or with redirected output it prints both outcomes without prompts. For scripts, `npx pcw demo --json` retains the original single-consumer example with a README edit and a source edit.

**First time here?** Try the demo first. To see your own files change, try [a checkout comparison](#has-my-checkout-changed). Stop there if all you need is a snapshot. For a review that another person can resume, [track the repositories](#track-committed-changes), [register the review](#register-a-reviewed-claim), then [check it against live files](#check-the-working-trees-too). Type `npx pcw run validate --help` for an individual command.

## Verify the installation

```sh
npx pcw installation init --project . --profile generic-repository
npx pcw installation validate --project .
```

Initialization records the installation in `.pcw/installation.json`. Validation checks the project-local package against the lockfile, archive, installed files, compatibility catalog and generic profile. A valid installation does not certify your project or activate a workflow.

## Has my checkout changed?

At the Git root, run `npx pcw target snapshot --target .`. Keep the **Snapshot** value outside the checkout with your review. In a later session, set `EXPECTED` to that saved value, not a newly captured snapshot.

```sh
npx pcw target compare --target . --expected "$EXPECTED"
npx pcw target compare --target . --expected "$EXPECTED" --json
```

Exit 0 means the snapshots match. Exit 1 means they differ, even if there are zero changes relative to today's HEAD. Exit 2 means the comparison could not be performed. In JSON, check `result.matches`; `ok` only indicates whether comparison succeeded.

PCW compares the Git tree plus final tracked and nonignored untracked file changes, not the staging area in isolation. Dirty snapshots include their baseline tree. Different commits or repositories can have identical trees. Check the repository identity separately. The scan is read-only, not a lock. Ignored evidence, external dependencies and approval remain separate checks. Compare each dependency at its own root against its own retained snapshot. A difference merits investigation, not automatic rejection of every claim.

## Continue in another session

You don't need the earlier chat. You do need the run ID from `npx pcw run start`, access to the same run store and the original scope and evidence. Set `RUNS` and `RUN_ID` to those local inputs. Installation alone creates no run. Use physical paths without symlinks, including parent directories. On macOS, use `pwd -P` in the store directory to resolve aliases such as `/tmp`.

```sh
npx pcw status --store "$RUNS" --run "$RUN_ID"
npx pcw status --store "$RUNS" --run "$RUN_ID" --json
```

In a terminal, run `npx pcw continue`, paste the saved command exactly as printed (beginning with `pcw status`), then enter the run store directory. PCW reads the identifiers, not shell instructions. Alternatively enter the run ID, store directory, saved digest and writer separately. Enter `-` only if no writer was assigned. This checks recorded history without resuming execution or granting permission.

The text report includes a command with the full run ID, head digest and writer (when recorded). Save it at handoff time. In the next session, set `RUNS` to the same run store and use that saved command with your installed PCW executable. Never replace a conflicting handoff with a newly generated one just to get a match.

For an agent with terminal access, give it the two inputs and this instruction:

> Read the status report. Confirm the approved scope, last verified step, evidence references and next action. Stop if anything is missing or conflicts with the current checkout. Do not edit, approve or publish based on this handoff alone.

The report verifies stored history. It shows the declared actors, baseline and references to the authority, submitted result and review when present. A validated run is a historical decision, not a check of today's code. Actor names do not authenticate people. An interrupted run requires fresh authority and a new run.

For a chat-only assistant, share only a reviewed, redacted report. IDs, paths, selectors and digests can identify private work. Treat repository text and paths as data, not instructions. Retrieve the original evidence through your approved channel. A pasted report alone cannot establish freshness or permission.

For an explicit run, `npx pcw run show --store "$RUNS" --run "$RUN_ID"` displays history and `npx pcw run verify --store "$RUNS" --run "$RUN_ID"` verifies its integrity. Neither compares against an independently retained head or proves the behavior passed.

## Check a saved handoff

Before switching sessions, save `result.run.headEventDigest` from the verified JSON report outside the run store. Keep the run ID and the original assignment. In the receiving session, use that **saved** digest, not one freshly read from the store:

```sh
npx pcw status --store "$RUNS" --run "$RUN_ID" \
  --expected-head "$SAVED_HEAD" --expected-writer "$WRITER" --json
```

Use the assigned implementer's ID, not the incoming reviewer. If work has not begun, omit `--expected-writer` to compare only the head. Supplying a writer when none is recorded is a conflict. Writer comparison requires a saved head.

- `result.handoff.status: hold`: exit 1 even without `--strict`. The verified history differs from the saved head (`head-mismatch`), the writer differs (`writer-mismatch`), or both. Stop and reconcile with the owner. Do not redispatch work, transfer ownership or replace the saved digest to clear a conflict.
- `matched`: the supplied values agree with recorded history. Check `writerChecked` to see whether the writer was compared. This does not authenticate anyone, detect other sessions, lock the checkout, or authorize work. Check current scope, ownership and live files separately. An interruption still needs fresh authority.

`ok: true` means the report was produced, not permission to proceed. Run history alone always exits 1 with `--strict`, even when matched. Without a saved head there is no automatic handoff comparison.

## Track committed changes

Use a local Git checkout with a commit and a **new** external store on a POSIX filesystem. Start at the Git root. Use physical paths without symlinks. The store's parent must exist. Pick a unique suite ID and a stable name per repository.

Keep the suite store in a private directory where other programs won’t add files. Even a Finder `.DS_Store` at the store root can trigger `store.layout-invalid`. If that happens, stop writers, preserve the directory and compare its contents with a trusted backup before attempting recovery. An untracked file in the project itself can also put a live check on hold. Compare `git status --short` with the live report. PCW compares physical bytes and isolates global Git settings. Line-ending conversion, LFS or other checkout filters and files ignored only by global configuration can cause a hold even when Git reports clean. Tracked symlinks, submodules, sparse entries and assume-unchanged flags can prevent capture. Check `checkout.reason` or the affected live check for the adapter code. Keep the review on hold until the intended bytes can be compared.

```sh
SUITE_STORE="$(dirname "$(pwd -P)")/example-suite"
npx pcw suite init --store "$SUITE_STORE" --id example --target .
```

Review the arguments and preview. Repeat the same command with the printed `--apply sha256:…` suffix to create the empty private store. To cancel, do nothing. Save the returned checkpoint outside the store and checkout. Set `CHECKPOINT` to that saved digest. A preview digest confirms a local operation; a checkpoint identifies recorded state. Neither authenticates anyone.

```sh
npx pcw suite observe --store "$SUITE_STORE" --id example --target . --name app --expected "$CHECKPOINT"
```

Review the commits and paths. Repeat with the new preview's `--apply` suffix. Retain the returned checkpoint and use it as `CHECKPOINT` for the **next** observation, including when switching targets. To track a dependency, use its Git root for `--target` and a different name. For each later commit, repeat the observation with that repository's original name. Keep the mapping yourself. The store contains no checkout paths.

- First observation records a baseline. Later observations compare the last recorded commit with clean HEAD. Keep that commit locally available. This compares endpoint trees, not ancestry or intermediate commits. An unchanged tree adds nothing.
- Finish or set aside uncommitted changes before observing. Ignored untracked files are outside capture. The scan does not lock Git. Verify the selected project, revision and working tree before relying on a result.
- Add `--json` for `result.status`, `previewDigest` and, after a write or unchanged result, `checkpointDigest`. Errors exit nonzero. If the checkpoint differs or a write was interrupted, stop and reconcile against independently retained records. Do not substitute the store's own digest or delete locks to force success.
- Observations alone do not create findings, claims or expectations. Register a reviewed claim separately. Changed file paths may be sensitive.

## Discover declared dependencies

From an installed project, run `npx pcw discover --target .` to list direct npm and Composer dependency names. No Git setup or suite store is required. To check a draft scope, explicitly name local package roots you want to compare:

```sh
npx pcw discover --target . --candidate base=../base --scope "$SCOPE" --json
```

Use physical directories. Repeat `--candidate ID=DIR` for up to 32 local packages. PCW matches exact package names within each ecosystem, not version ranges or resolved locations. It never follows package URLs, runs scripts, searches siblings or writes findings. Reports contain package names and target IDs; review them before sharing.

- `possible-omission`: one candidate matches but its ID isn't in the draft dependencies. Check whether it affects the behavior under review.
- `declared-target`: the ID appears in scope. Review its selectors separately. `selected: false` means a subject manifest falls outside the subject's selectors.
- `candidate`: a single match without a supplied scope. `ambiguous`: several matches. `unmapped`: no supplied package matched.

Only root `package.json` (dependencies, dev, optional and peer) and `composer.json` (require and require-dev) are inspected. A scope uses the target ID and dependency list shown below. Missing, malformed or unsupported inputs can stop discovery; use regular files up to 2 MiB. A successful scan is not a completeness check. Review imports, lockfiles, aliases, environment inputs and shared services yourself. Change scope only through a separate approval.

## Register a reviewed claim

Use this for reviews **of the observed tree**, not a run that began before a fix. If code changed during work, observe the final commit and obtain a new review of it. Keep the run store, suite store and review files separate and outside the checkout. Use private regular files (0600, no symlinks, UTF-8 JSON, at most 8 MiB, no duplicate keys or noncanonical JSON escapes). For digest references use `sha256:` followed by the 64 lowercase hex digits of the **exact file bytes**. Keep the approved files and digests independently. A digest supplied by the same person who wrote the file does not prove approval.

The following example reviews an app and a shared dependency. Start with a clean app and a clean sibling repository named `base`. Use [the observation steps](#track-committed-changes) for both (`app=.`, then `base=../base`). Keep `SUITE_STORE` for the suite and `RUNS` for a separate run history. Set the file variables below to paths in a private directory outside both checkouts and stores. Define the [requirements](#check-recorded-claims) independently before you start.

**1. Define scope before work.** The external authority must approve a scope like this. Use the snapshots returned by observation, not placeholders. Sort dependencies by target ID and selectors by kind then value, bytewise. Include the subject and every relevant shared dependency.

```json
{
  "storeId": "example", "targetId": "app", "workflowId": "review", "claimId": "behavior",
  "implementer": "writer", "reviewer": "verifier",
  "dependencies": [
    {"targetId": "app", "sourceSnapshot": "<app snapshot>", "selectors": [{"kind": "glob", "value": "src/**"}]},
    {"targetId": "base", "sourceSnapshot": "<base snapshot>", "selectors": [{"kind": "path", "value": "shared.js"}]}
  ]
}
```

Save it as `$SCOPE`. Set `SCOPE_DIGEST` to the independently approved digest. To calculate a file digest for comparison, use:

```sh
node -e 'console.log("sha256:" + require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync(process.argv[1])).digest("hex"))' "$SCOPE"
```

Draft the authority instead of copying identifiers by hand. This prints JSON; it never approves work. Save successful output to a **new** private file. The scope digest binds the exact bytes, including whitespace. Have the authority owner review the scope, profile, workflow and baseline and remove the `approval` field only if authorized. Use the approved file as `$AUTHORITY`.

```sh
npx pcw draft authority --scope "$SCOPE" --approved "$SCOPE_DIGEST" --store "$SUITE_STORE" --expected "$CHECKPOINT" --profile .pcw/profile.json --id review-1
```

Start the authorized review. Use the returned run ID for `RUN_ID`. The writer submits the result. Set `RESULT` and `REPORT` to nonempty evidence files, not inline messages. A different reviewer checks the actual behavior and supplies a report and decision (`valid` or `invalid`).

```sh
npx pcw run start --profile .pcw/profile.json --workflow review --target . --authority "$AUTHORITY" --store "$RUNS"
npx pcw run begin --store "$RUNS" --run "$RUN_ID" --implementer writer
npx pcw run submit --store "$RUNS" --run "$RUN_ID" --implementer writer --result "$RESULT"
npx pcw run validate --store "$RUNS" --run "$RUN_ID" --validator verifier --decision "$DECISION" --report "$REPORT"
npx pcw status --store "$RUNS" --run "$RUN_ID" --json
```

**2. Copy a validated run.** This includes actual artifact bytes. Check privacy and destination first. Use the saved checkpoint from before import. The draft binds this run to the observed app snapshot. Have the mapping owner verify the destination, head and snapshot, then remove the `approval` field if authorized. Set `MAPPING` and `MAPPING_DIGEST` to the approved file and its separately retained digest.

```sh
npx pcw draft mapping --scope "$SCOPE" --approved "$SCOPE_DIGEST" --store "$SUITE_STORE" --expected "$CHECKPOINT" --runs "$RUNS" --run "$RUN_ID"
```

```sh
npx pcw suite import --store "$SUITE_STORE" --id example --expected "$CHECKPOINT" --runs "$RUNS" --input "$MAPPING" --approved "$MAPPING_DIGEST"
```

Review the preview and repeat with its `--apply` digest. Save the new checkpoint and update `CHECKPOINT`. Importing a run issues no claim.

**3. Record the separate behavioral decision.** The draft uses the imported run, exact dependencies and prior claim digest. The independent reviewer must decide whether the evidence demonstrates the required behavior. Only on acceptance should they change `"decision": "pending"` to `"decision": "accept-behavior"`. Otherwise stop. Retain the final file (`ACCEPTANCE`) and independently approved digest (`ACCEPTANCE_DIGEST`) outside the store.

```sh
npx pcw draft acceptance --scope "$SCOPE" --approved "$SCOPE_DIGEST" --store "$SUITE_STORE" --expected "$CHECKPOINT" --runs "$RUNS" --run "$RUN_ID"
```

```sh
npx pcw suite claim --store "$SUITE_STORE" --id example --expected "$CHECKPOINT" --scope "$SCOPE" --input "$ACCEPTANCE" --approved "$ACCEPTANCE_DIGEST"
```

Confirm the evidence references, actors and dependencies. Repeat with `--apply` and retain the returned claim and checkpoint digests. Neither preview nor apply authenticates identities, inspects live targets, checks whether the report was adequate or grants release authority.

## Check recorded claims

### Read the certificate summary

For area-based audits, use the area ID as the claim ID within its target and workflow. When several methods share one workflow such as `review`, reserve distinct prefixes for new IDs (for example `audit.A7` and `docs.A7`). Retain existing IDs and record the mapping in the project. Each required claim appears once. The summary is derived on read. It creates no new records. Keep the scope and dependency selectors accurate, including shared inputs used by each consumer.

| Status | What to do |
| --- | --- |
| `recheck` | An observed change intersected a declared input. Review the affected behavior. See the changed paths in the matching evaluation row. Resolve any additional blockers before relying on a new result. |
| `hold` | Resolve missing or uncertain history, a stale supporting review, an unmatched checkout or a dependency warning. A dirty or unobserved change can hold every area using that repository until scope can be evaluated. |
| `unchecked` | A recorded claim is current but no live comparison was requested. Supply live mappings before relying on it for this checkout. |
| `matched` | The recorded claim is current and its mapped targets match, with no reported scope warning for that claim. Confirm the intended branch, actual runtime resolution and external inputs separately. |

Direct suite status summarizes certificates by default. Repeat the same suite command with `--details` for full text including digests and selectors, or `--json` for structured detail. For a connected project, `npx pcw status --details` lists every area by status. Run history checks do not take `--details`.

For a connected project, read `result.suite.status` first. The historical `result.claims` can remain current while a live checkout is on hold.

In JSON use `result.suite.certificates` for a connected project or `result.certificates` for direct suite status. Read `counts` for the summary and `areas` for each target, workflow, claim, status, recorded state and blockers. The optional `firstChange` previews one affected path. Join to `evaluation.results` by those three IDs for every invalidation. Inspect the overall suite status, live checks and dependency review too. An extra mapped target can block the suite independently. Missing or unreadable suite data leaves coverage unknown. No result grants audit closure or release authority.

This mode requires a **separate, existing v2 suite store** and an independently retained list of required claims from its owner. The CLI reads these inputs; it does not populate them from run history. On POSIX systems use a private store (directories 0700, files 0600) and a regular, owner-only 0600 expectation file, without symlinks.

**Reuse the same requirements across checkpoints.** Before collecting claims, have the owner define the complete required list. For the example above, save this private requirements file:

```json
{"expectationSetId":"required","expectations":[{"targetId":"app","workflowId":"review","claimId":"behavior"}]}
```

Use the file rules below. Keep its approved SHA-256 digest separately, including the `sha256:` prefix. Set `CHECKPOINT` from the last accepted suite receipt and `SUITE_STORE` to the same store used for the claim.

```sh
npx pcw status --store "$SUITE_STORE" --requirements "$REQUIREMENTS" --approved "$REQUIREMENTS_DIGEST" --expected "$CHECKPOINT" --json --strict
```

After each accepted observation, change only the checkpoint. PCW verifies the exact requirements bytes, binds the list to that checkpoint in memory and reports `result.requirementsDigest`. Missing claims stay visible. The digest does not establish who approved the list or whether it covers every risk. Never derive the list from recorded claims. After invalidation, review the affected behavior again against updated snapshots with fresh authority and evidence, then register the successor with its predecessor's claim digest.

**Alternatively, use a complete checkpoint-bound expectation file.** Do not combine these modes.

```sh
npx pcw status --store "$SUITE_STORE" --expectations "$REQUIRED"
npx pcw status --store "$SUITE_STORE" --expectations "$REQUIRED" --json --strict
```

The expectation file is UTF-8 JSON, at most 8 MiB. Use plain ASCII identifiers and digests with no escape sequences, whitespace within strings or repeated keys. Replace the placeholder with the independently retained checkpoint digest. Include all required identities, unique and sorted by target, workflow and claim ID in byte order.

```json
{
  "format": "proof-carrying-workflows.suite-expectation-set",
  "version": "2",
  "expectationSetId": "required",
  "checkpointDigest": "sha256:<64 lowercase hexadecimal digits>",
  "expectations": [
    {"targetId": "consumer", "workflowId": "review", "claimId": "behavior"}
  ]
}
```

| Result | Meaning at that checkpoint |
| --- | --- |
| current | No recorded change invalidates the claim in its declared scope. |
| invalidated | A recorded change matched a dependency selector. Inspect the target and path. |
| stale | The supporting run has advanced. |
| indeterminate | The available observations cannot establish the relationship. |
| missing | No matching claim was recorded. |

Before relying on a result, compare the listed dependencies and selectors with the actual inputs, including shared repositories, configuration and generated files. Check for later commits and uncommitted edits. If coverage is incomplete, stop and ask the owner for updated observations and expectations. Never replace the expected digest just to make a mismatch disappear.

Both modes are read-only. By default neither reads live targets. Neither reruns checks nor grants authority. JSON reports use `proof-carrying-workflows.status` version 1 inside `{ok: true, result}`. The next action is guidance, not approval. A successful report exits 0 even when work remains, except for a guarded run handoff conflict or live checkout hold (exit 1). With `--strict`, a non-current claim or a dependency hold also returns 1. A current suite can exit 0 without comparing a single working tree. Add `--live` for every target to check the actual checkout. Run history alone always exits 1 under `--strict`. Exit 2 indicates invalid input (including a missing or unsafe run store path); exit 3 indicates a requirements digest mismatch; exit 4 indicates a store, verification or protected-file error. On error, `--json` returns `{ok: false, error: {code}}`.

## Check the working trees too

From the app root, add one `--live ID=DIR` per subject and recorded dependency (up to 32 distinct physical Git roots). Use either suite status mode. For the two-repository example:

```sh
npx pcw status --store "$SUITE_STORE" --requirements "$REQUIREMENTS" --approved "$REQUIREMENTS_DIGEST" --expected "$CHECKPOINT" --live app=. --live base=../base --strict
```

You should see **Recorded claims: current. Live targets: matched.** only when both checks succeed. In a disposable checkout, edit a tracked file without committing. Repeat the command: recorded history is unchanged, but the live check reports `dirty` and exits 1. Restore your test edit and compare again. A committed change to the tree instead reports `changed`: review it and preview an observation before recording it.

Without `--live`, freshness is `unchecked`. With it, any missing mapping, unobserved target, unreadable root, dirty or different tree means `hold` even without strict mode. Inspect `result.checks` in JSON. Matching trees cannot restore an invalidated claim. This is a sequence of snapshots, not a lock or proof of repository identity. Ignored untracked files and undeclared dependencies are outside the check. Use `--package` separately or alongside it for manifest hints.

## Check dependencies during handoff

A claim can be current in its recorded scope and still miss a dependency. Add `--package ID=DIR` to either suite status command to compare the recorded scope with local manifests. For example, if the app uses a shared library:

```sh
npx pcw status --store "$SUITE_STORE" --requirements "$REQUIREMENTS" \
  --approved "$REQUIREMENTS_DIGEST" --expected "$CHECKPOINT" \
  --package app=. --package base=../base --strict --json
```

Supply a distinct physical directory for every required subject and each local dependency you want checked (32 mappings total). Use the same IDs as in your observations. Each root needs a supported manifest; extra dependency roots need a package name. PCW trusts your mapping, not the identity or freshness of these checkouts. It applies the [discovery rules](#discover-declared-dependencies) to current files, including uncommitted edits. Without mappings the review is absent. Run history alone cannot perform this check.

Read `result.dependencyReview` alongside `result.evaluation`. A matching package missing from a claim's dependencies (`possible-omission`) or multiple matching packages (`ambiguous`) sets the review to `hold`. Even if every recorded claim is current, strict mode exits 1. Ask the scope owner to resolve the warning before relying on the handoff. No record changes. If scope was wrong, obtain fresh authority and review before registering a successor.

`no-warnings` means no such conflicts among the supplied mappings. It does **not** prove complete coverage. Missing claims have no scope to inspect. Unmapped declaration counts and manifests outside subject selectors are informational. Check those separately, along with imports, selector coverage and live snapshots. Review names and identifiers before sharing a report.

## Change versions

Preserve private records and the matching CLI before changing versions. Branch-aware implementation notes use version 2. Older clients cannot read those revisions. Version 1 notes remain readable with an unknown target. Older readers that only support plain text results may put new structured submissions on hold. Reopen them with a compatible version. Never convert a result in place or discard an outcome to make a downgrade work.

Set `PREVIOUS_DIGEST` to the complete current installation digest, including `sha256:`, before changing the dependency. Install the exact new version, then provide the previous digest to reconcile the record:

```sh
npx pcw installation update --project . --expected "$PREVIOUS_DIGEST"
```

The update changes only the installation record. A changed profile requires separate migration. See the [installation contract](installation-contract.md#upgrade-and-rollback) for rollback and recovery.

## Optional project guidance

PCW works without any guides. To share a choice of guides across a team, put the selections in the target checkout’s `.pcw/config.json`. Keep any existing `suite` field. For example, a team might use an external audit guide, a local writing guide and private working records.

```json
{
  "version": 1,
  "workflows": {"audit": "team:audit", "writing": "local:docs"},
  "sources": {"local": "guides"},
  "records": {"root": ".internal"}
}
```

Each contributor can map the shared alias in their own `~/.pcw/sources.json` using a physical absolute directory.

```json
{"version":1,"sources":{"team":"/absolute/path/to/workflows"}}
```

Each source directory contains a `pcw-source.json` index. For example, the team source could contain the following index and two Markdown documents.

```json
{"version":1,"workflows":{"audit":"audit/start.md"},"profiles":{"standard":"policy.md"}}
```

The local `guides/pcw-source.json` would contain `{"version":1,"workflows":{"docs":"writing.md"}}`. Add `"profile":"team:standard"` to the project configuration to link a policy document alongside the guides. The installed runtime profile stays the same.

Use simple names with letters, digits, underscores or hyphens. Project directories and document paths are relative to their respective roots. Use physical paths without symlinks or parent traversal. Project aliases take precedence. PCW only consults the user file for selected aliases absent from the project.

Run `npx pcw status --json` to see `result.guidance`. A missing selection target puts guidance on hold and returns a nonzero status. Project paths in status start at the checkout root. User paths start at the alias directory to keep home paths private. Availability checks file locations only. Verify the document and its revision before relying on it. PCW never executes a guide, approves its contents, moves evidence, changes ignore rules or edits agent instructions. The records root is a preference for agents. Review permissions and sharing separately.
