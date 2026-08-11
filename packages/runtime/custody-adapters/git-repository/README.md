# Git Repository Custody Adapter

This private adapter publishes one canonical suite-anchor publication to a caller-provided dedicated clean local Git repository and an explicit local bare repository. Its default and `./contracts` entries are pure. Filesystem and no-shell Git behavior is available only from `./publication`.

The adapter compares the exact externally supplied provider head, appends one publication on the fixed `pcw-suite-anchor` branch, creates a local commit before attempting a fast-forward-only push, and re-reads the exact bytes from the bare repository. A retry recognizes only exact challenge-owned pre-commit files or the exact challenge-owned local commit; any other dirty state rejects. A lost response is resolved by querying the exact remote ref; unrelated movement produces `diverged` and stops. Caught pre-commit failure restores the exact previously clean checkout or reports `cleanup-failed`.

The provider receipt is noncanonical process output. It always identifies `providerScope: "local-bare-repository"` and states that remote durability and rollback resistance are not asserted. This package has no remote-provider registry, URL transport, force push, merge, branch-protection claim, credentials, network behavior, or current-policy selection.
