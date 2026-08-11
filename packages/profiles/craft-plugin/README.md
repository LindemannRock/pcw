# Craft plugin profile family

The Craft plugin family contains three product packages:

- [`profile/`](profile/) owns strict adoption configuration, read-only target inspection, sanitized reports, domain-authority construction, and package-local contract tests.
- [`evidence/`](evidence/) consumes the profile and generic runtime contracts to materialize and bind authorized evidence proposals. Its default entry remains pure; executable inspection is an explicit separate capability.
- [`suite-store/`](suite-store/) maps validated profile/adoption reports to portable suite target identities, explicit workflow expectations, dependency proposals, and claims cross-bound to independently retained Craft, authority, and domain-result inputs. Its default entry remains pure; live lifecycle-record comparison is an explicit read-only capability.

Dependencies flow one way: the evidence bridge and suite-store adapter may depend on the profile and generic runtime packages; the profile does not depend on either outer adapter, validation scenarios, or Craft workspace internals. No family package imports from [`validation/`](../../../validation/).

Optional cross-package scenarios live under [`validation/scenarios/craft-plugin/`](../../../validation/scenarios/craft-plugin/) and consume these packages without copying their contracts or implementation.
