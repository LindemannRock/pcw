# Git Repository Custody Adapter

This private adapter publishes one canonical suite-anchor publication to a caller-provided dedicated clean local Git repository and an explicit local bare repository. Its default and `./contracts` entries are pure. Filesystem and no-shell Git behavior is available only from `./publication`.

The adapter compares the exact externally supplied provider head, appends one publication on the fixed `pcw-suite-anchor` branch, and publishes the complete canonical trust policy at `policies/<policy-digest>.json`. It creates a local commit before attempting a fast-forward-only push and re-reads the exact publication, publication-head, and policy bytes from the bare repository. A retry recognizes only exact challenge-owned pre-commit files or the exact challenge-owned local commit; any other dirty state rejects. A lost response is resolved by querying the exact remote ref; unrelated movement produces `diverged` and stops. Caught pre-commit failure restores the exact previously clean checkout or reports `cleanup-failed`.

The additive version-2 request publishes the compact public commitment and full public v2 policy while retaining the complete checkpoint only as private verification input. Genesis fixes the branch to one publication version; a mixed v1/v2 predecessor fails closed. Version-1 request fields and emitted bytes are unchanged.

Every Git invocation is shell-free and disables hooks, signing, automatic maintenance, and automatic garbage collection. Disabling background repository maintenance is part of the ownership boundary: publication must not outlive an unjournaled maintenance child or race its transient lock files. Administrative trees are re-inspected around every mutation boundary; ordinary observed redirection or unsafe residue fails closed.

The provider receipt is noncanonical process output. It always identifies `providerScope: "local-bare-repository"` and states that remote durability and rollback resistance are not asserted. This package has no remote-provider registry, URL transport, force push, merge, branch-protection claim, credentials, network behavior, or current-policy selection.
