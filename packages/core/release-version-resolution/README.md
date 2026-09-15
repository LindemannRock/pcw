# Release version resolution contracts

This dependency-light core package defines provider-neutral version 1 records for explicit strategy selection, observation-only discovery, bounded candidates, projected or authoritative resolutions, and proportional currentness checks. It accepts facts; it does not inspect repositories, classify commits, select a release system, or interpret a language/framework annotation.

Discovery always returns `hold` and `authority: observation-only`. Even one likely strategy still requires an adopter-owned selection record. Resolution records distinguish `projected` from `authoritative`, bind the selected adapter and candidate, and use typed dependency digests so currentness can name exactly which inputs changed. Currentness compares the exact dependency-kind set: missing, changed, and newly supplied kinds make a retained result stale, while input order is irrelevant and duplicate kinds are rejected. Arbitrary strategy and adapter IDs keep manual and custom mechanisms possible.

Provider adapters live under `packages/runtime/release-version-adapters/`. Product mappings such as Craft annotation policy live under their profile family. The generic contract contains neither provider names nor product-language rules.
