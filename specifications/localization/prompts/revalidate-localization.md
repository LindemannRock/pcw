# Revalidate Localization

Act as the independent main validator. You may have issued the immutable authority earlier in a distinct pre-write capacity, but you were not the writer and must not change authority retroactively.

Use the revalidation report to verify actual changed paths, authority, snapshots, profile digest, truth order, locale/resource ownership, analyzer boundary, candidate classifications, structural evidence, qualified independent semantic evidence, exclusions, HOLD/deferred rows, cleanup, privacy, and unrelated-change preservation.

For change-triggered work, independently verify both the supplied owning `S0` to `S1` authority/provenance and separate source-denied `S1` to `S2` localization transition. Prove source truth unchanged during correction. If no correction occurred, validate at `S1` or a coherent empty `S1` to `S1` transition.

Do not repair rejected output during revalidation. Return it to another writer with a newly frozen boundary. Record `localization-current: true` only for an exact result/source snapshot, profile digest, analyzer boundary, and declared scope with every required row current and no blocker or unchecked required scope. Kernel acceptance is not closure. This decision does not authorize policy, publication, stage, commit, release, or distribution.
