# Adoption Readiness Contract

This product-level package defines the generic structured record used by an adopter to retain work that must finish before PCW activation or public product publication. It is outside the kernel, orchestrator, suite store, and workflow lifecycle specifications. The adopter owns the record and selects exactly one canonical location.

The record contains the adoption and target installation identities, parked source snapshots, current phase, external prerequisite, deterministic item queue, activation evaluation, product constraints, append-only transition history, exactly one next action, and a recovery instruction. Items retain their owning domain/workflow, requirement class, evidence, required and excluded scope, dependencies, external authority requirements, blocking phase, resolution criteria, writable-batch lease when applicable, and last accepted transition.

The queue is coordination state only. Adding or approving an item grants no write, implementation, migration, commit, publication, or activation authority; it cannot edit workflow lifecycle records or activate PCW. After seeding, every transition and writable batch must cite one of the item's separately retained required-authority references, never the item itself, and at most one item may own a lease for a target worktree. Unknown fields, values, dependencies, contradictory derived state, private absolute paths, and ambiguous transitions fail closed.

## Status lifecycle

The minimal lifecycle is `queued -> approved -> running -> complete`, with `blocked`, `rejected`, and `superseded` transitions at the bounded points enforced by the validator. An item cannot run or complete until every declared dependency is complete, following a valid supersession chain when applicable. Workers do not self-activate queued items. Every transition is appended, the current status must match the last accepted transition, and closed or superseded history remains in the record. The transition validator compares the previously accepted durable record with its successor, preserves existing item policy and evidence prefixes, rejects rewritten history or removed items, and requires one record transition citing the prior next action's external authority for every semantic update. A changed policy is represented by a new or superseding item rather than rewriting accepted history.

`complete` requires exact resolution evidence. When independent validation is required, it also requires accepted independent-validation evidence bound to a separately required validator authority; that authority cannot accept the item's completion transition itself. A superseded item must name a same-class replacement. Mandatory rejected work remains unresolved; a superseded mandatory item is represented by its replacement.

## Activation and recovery

The evaluator reports `Ready for activation: YES` only when the external prerequisite is met and every effective `required-before-activation` item is complete. `required-before-public-product-release` and `optional/future` items remain visible but do not block internal activation. This structural result never claims that audit, documentation, localization, release, or rollout work is complete.

Recovery validates the canonical record, requires fresh installation and profile observations to match the retained digests, and requires both retained content-addressed source commits to resolve exactly. The retained commits are baselines, not assertions that a future repository `HEAD` can never advance. Recovery then reconstructs the same parked phase and exactly one next action. Conversation history is not an input. Missing, stale, ambiguous, or contradictory state stops closed.
