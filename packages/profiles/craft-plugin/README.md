# Craft plugin profile family

The Craft plugin family contains five product packages:

- [`profile/`](profile/) owns strict adoption configuration, read-only target inspection, sanitized reports, domain-authority construction, and package-local contract tests.
- [`release-version/`](release-version/) owns explicit strategy-selection policy, observation-only discovery mapping, and read-only baseline/candidate `@since` consistency evaluation without depending on a concrete release adapter.
- [`evidence/`](evidence/) consumes the profile and generic runtime contracts to materialize and bind authorized evidence proposals. Its default entry remains pure; executable inspection is an explicit separate capability.
- [`suite-store/`](suite-store/) maps validated profile/adoption reports to portable suite target identities, explicit workflow expectations, dependency proposals, and claims cross-bound to independently retained Craft, authority, and domain-result inputs. Its default entry remains pure; live lifecycle-record comparison is an explicit read-only capability.
- [`quality-gate/`](quality-gate/) maps separately retained, offline-verified `runner-private-network` evidence into the narrow `composer-ci-full` technical claim used by suite-store topology. It binds plugin, Base, logging-library, vendor, and runtime evidence digests without asserting audit closure, domain currentness, or release readiness.

Dependencies flow one way: the evidence bridge, suite-store adapter, and quality-gate adapter may depend on the profile family and generic runtime packages; the profile does not depend on those outer adapters, validation scenarios, or Craft workspace internals. No family package imports from [`validation/`](../../../validation/).

Optional cross-package scenarios live under [`validation/scenarios/craft-plugin/`](../../../validation/scenarios/craft-plugin/) and consume these packages without copying their contracts or implementation.
