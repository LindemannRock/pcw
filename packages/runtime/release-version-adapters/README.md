# Release version adapters

Concrete release-mechanism adapters live in this package family. They depend inward on the provider-neutral release-version-resolution contract; that contract and the kernel never depend back on an adapter. Callers explicitly import and select one adapter. Discovery is observation-only and is not a registry or an authority-selection mechanism.

The first adapter is [`release-please/`](release-please/). Its deliberately narrow version 1 boundary reuses the hardened Git adapter's full working-tree capture, cross-binds that observation to its Release Please-specific commit range, and validates an evidence-bound result produced by an official pinned tool integration. It does not maintain a weaker parallel working-tree scanner or reimplement that tool's Conventional Commit calculation.
