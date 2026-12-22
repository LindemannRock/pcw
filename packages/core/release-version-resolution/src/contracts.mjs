/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';

import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';

import {ReleaseVersionContractError} from './errors.mjs';

export const RELEASE_VERSION_SELECTION_FORMAT = 'proof-carrying-workflows.release-version-strategy-selection';
export const RELEASE_VERSION_DISCOVERY_FORMAT = 'proof-carrying-workflows.release-version-strategy-discovery';
export const RELEASE_VERSION_CANDIDATE_FORMAT = 'proof-carrying-workflows.release-version-candidate';
export const RELEASE_VERSION_RESOLUTION_FORMAT = 'proof-carrying-workflows.release-version-resolution';
export const RELEASE_VERSION_CURRENTNESS_FORMAT = 'proof-carrying-workflows.release-version-currentness';
export const RELEASE_VERSION_CONTRACT_VERSION = '1';

const DIGEST = /^sha256:[0-9a-f]{64}$/u;
const ID = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/u;
const VERSION = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u;

function fail(code) { throw new ReleaseVersionContractError(code); }
function object(value, code) { if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(code); }
function exact(value, keys, code) {
  object(value, code);
  if (Object.keys(value).sort().join('\0') !== [...keys].sort().join('\0')) fail(code);
}
function text(value, code) { if (typeof value !== 'string' || value.length === 0 || /[\u0000-\u001f\u007f]/u.test(value)) fail(code); }
function id(value, code) { if (typeof value !== 'string' || !ID.test(value)) fail(code); }
function digest(value, code) { if (typeof value !== 'string' || !DIGEST.test(value)) fail(code); }
function semver(value, code) { if (typeof value !== 'string' || !VERSION.test(value)) fail(code); }

export function digestReleaseVersionRecord(value) {
  return `sha256:${createHash('sha256').update(stableStringify(value)).digest('hex')}`;
}

export function validateReleaseVersionStrategySelection(value) {
  exact(value, ['format', 'version', 'id', 'strategyId', 'adapter', 'component'], 'selection.invalid');
  if (value.format !== RELEASE_VERSION_SELECTION_FORMAT || value.version !== RELEASE_VERSION_CONTRACT_VERSION) fail('selection.version');
  id(value.id, 'selection.id');
  id(value.strategyId, 'selection.strategy-id');
  exact(value.adapter, ['id', 'version'], 'selection.adapter');
  id(value.adapter.id, 'selection.adapter-id');
  text(value.adapter.version, 'selection.adapter-version');
  text(value.component, 'selection.component');
  return canonicalize(value);
}

export function createReleaseVersionStrategyDiscovery(signals) {
  if (!Array.isArray(signals)) fail('discovery.signals');
  const normalized = signals.map((signal) => {
    exact(signal, ['kind', 'path', 'strategyIds', 'digest'], 'discovery.signal');
    id(signal.kind, 'discovery.signal-kind');
    text(signal.path, 'discovery.signal-path');
    digest(signal.digest, 'discovery.signal-digest');
    if (!Array.isArray(signal.strategyIds) || signal.strategyIds.length === 0) fail('discovery.signal-strategies');
    const strategyIds = [...new Set(signal.strategyIds)];
    strategyIds.forEach((item) => id(item, 'discovery.signal-strategy'));
    if (strategyIds.length !== signal.strategyIds.length) fail('discovery.signal-strategy-duplicate');
    return {...signal, strategyIds: strategyIds.sort()};
  }).sort((left, right) => left.path.localeCompare(right.path, 'en'));
  const candidates = [...new Set(normalized.flatMap(({strategyIds}) => strategyIds))].sort();
  const reason = candidates.length === 0 ? 'no-strategy-signals' : candidates.length === 1 ? 'adopter-selection-required' : 'ambiguous-or-conflicting-signals';
  return canonicalize({
    format: RELEASE_VERSION_DISCOVERY_FORMAT,
    version: RELEASE_VERSION_CONTRACT_VERSION,
    status: 'hold',
    authority: 'observation-only',
    reason,
    candidateStrategyIds: candidates,
    signals: normalized,
  });
}

export function validateReleaseVersionStrategyDiscovery(value) {
  exact(value, ['format', 'version', 'status', 'authority', 'reason', 'candidateStrategyIds', 'signals'], 'discovery.invalid');
  const rebuilt = createReleaseVersionStrategyDiscovery(value.signals);
  if (stableStringify(value) !== stableStringify(rebuilt)) fail('discovery.inconsistent');
  return rebuilt;
}

function validateDependency(item) {
  exact(item, ['kind', 'digest'], 'candidate.dependency');
  id(item.kind, 'candidate.dependency-kind');
  digest(item.digest, 'candidate.dependency-digest');
}

export function validateReleaseVersionCandidate(value) {
  exact(value, ['format', 'version', 'currentVersion', 'releaseBoundary', 'candidateSnapshot', 'commitRange', 'dependencies'], 'candidate.invalid');
  if (value.format !== RELEASE_VERSION_CANDIDATE_FORMAT || value.version !== RELEASE_VERSION_CONTRACT_VERSION) fail('candidate.version');
  semver(value.currentVersion, 'candidate.current-version');
  exact(value.releaseBoundary, ['revision', 'snapshot'], 'candidate.release-boundary');
  text(value.releaseBoundary.revision, 'candidate.release-boundary-revision');
  text(value.releaseBoundary.snapshot, 'candidate.release-boundary-snapshot');
  exact(value.candidateSnapshot, ['revision', 'tree', 'workingStateDigest'], 'candidate.snapshot');
  text(value.candidateSnapshot.revision, 'candidate.revision');
  text(value.candidateSnapshot.tree, 'candidate.tree');
  digest(value.candidateSnapshot.workingStateDigest, 'candidate.working-state');
  exact(value.commitRange, ['count', 'digest', 'commits'], 'candidate.commit-range');
  if (!Number.isSafeInteger(value.commitRange.count) || value.commitRange.count < 0 || value.commitRange.count !== value.commitRange.commits?.length) fail('candidate.commit-count');
  digest(value.commitRange.digest, 'candidate.commit-range-digest');
  const commits = new Set();
  for (const commit of value.commitRange.commits) {
    exact(commit, ['id', 'parentIds', 'messageDigest'], 'candidate.commit');
    text(commit.id, 'candidate.commit-id');
    if (commits.has(commit.id)) fail('candidate.commit-duplicate');
    commits.add(commit.id);
    if (!Array.isArray(commit.parentIds)) fail('candidate.commit-parents');
    commit.parentIds.forEach((parent) => text(parent, 'candidate.commit-parent'));
    digest(commit.messageDigest, 'candidate.commit-message-digest');
  }
  if (!Array.isArray(value.dependencies)) fail('candidate.dependencies');
  const kinds = new Set();
  for (const dependency of value.dependencies) {
    validateDependency(dependency);
    if (kinds.has(dependency.kind)) fail('candidate.dependency-duplicate');
    kinds.add(dependency.kind);
  }
  const sorted = [...value.dependencies].sort((left, right) => left.kind.localeCompare(right.kind, 'en'));
  if (stableStringify(sorted) !== stableStringify(value.dependencies)) fail('candidate.dependency-order');
  return canonicalize(value);
}

export function validateReleaseVersionResolution(value) {
  exact(value, ['format', 'version', 'id', 'selection', 'candidate', 'status', 'authority', 'resolvedVersion', 'evidence', 'holdReasons', 'dependencies'], 'resolution.invalid');
  if (value.format !== RELEASE_VERSION_RESOLUTION_FORMAT || value.version !== RELEASE_VERSION_CONTRACT_VERSION) fail('resolution.version');
  id(value.id, 'resolution.id');
  const selection = validateReleaseVersionStrategySelection(value.selection);
  const candidate = validateReleaseVersionCandidate(value.candidate);
  if (!['resolved', 'hold'].includes(value.status)) fail('resolution.status');
  if (!Array.isArray(value.dependencies)) fail('resolution.dependencies');
  const kinds = new Set();
  for (const dependency of value.dependencies) {
    validateDependency(dependency);
    if (kinds.has(dependency.kind)) fail('resolution.dependency-duplicate');
    kinds.add(dependency.kind);
  }
  if (stableStringify([...value.dependencies].sort((a, b) => a.kind.localeCompare(b.kind, 'en'))) !== stableStringify(value.dependencies)) fail('resolution.dependency-order');
  if (!Array.isArray(value.holdReasons)) fail('resolution.hold-reasons');
  value.holdReasons.forEach((reason) => id(reason, 'resolution.hold-reason'));
  if (value.status === 'resolved') {
    if (!['projected', 'authoritative'].includes(value.authority)) fail('resolution.authority');
    semver(value.resolvedVersion, 'resolution.resolved-version');
    exact(value.evidence, ['kind', 'digest'], 'resolution.evidence');
    id(value.evidence.kind, 'resolution.evidence-kind');
    digest(value.evidence.digest, 'resolution.evidence-digest');
    if (value.holdReasons.length !== 0) fail('resolution.hold-reasons');
  } else if (value.authority !== null || value.resolvedVersion !== null || value.evidence !== null || value.holdReasons.length === 0) fail('resolution.hold-shape');
  return canonicalize({...value, selection, candidate});
}

export function createReleaseVersionResolution({id: recordId, selection, candidate, status, authority = null, resolvedVersion = null, evidence = null, holdReasons = [], additionalDependencies = []}) {
  const normalizedSelection = validateReleaseVersionStrategySelection(selection);
  const normalizedCandidate = validateReleaseVersionCandidate(candidate);
  const dependencies = [
    {kind: 'strategy-selection', digest: digestReleaseVersionRecord(normalizedSelection)},
    {kind: 'candidate', digest: digestReleaseVersionRecord(normalizedCandidate)},
    {kind: 'candidate-head', digest: digestReleaseVersionRecord(normalizedCandidate.candidateSnapshot.revision)},
    {kind: 'candidate-tree', digest: digestReleaseVersionRecord(normalizedCandidate.candidateSnapshot.tree)},
    {kind: 'candidate-working-state', digest: normalizedCandidate.candidateSnapshot.workingStateDigest},
    {kind: 'commit-range', digest: normalizedCandidate.commitRange.digest},
    {kind: 'current-released-version', digest: digestReleaseVersionRecord(normalizedCandidate.currentVersion)},
    {kind: 'release-boundary', digest: digestReleaseVersionRecord(normalizedCandidate.releaseBoundary)},
    ...normalizedCandidate.dependencies,
    ...additionalDependencies,
  ].sort((a, b) => a.kind.localeCompare(b.kind, 'en'));
  return validateReleaseVersionResolution({
    format: RELEASE_VERSION_RESOLUTION_FORMAT,
    version: RELEASE_VERSION_CONTRACT_VERSION,
    id: recordId,
    selection: normalizedSelection,
    candidate: normalizedCandidate,
    status,
    authority,
    resolvedVersion,
    evidence,
    holdReasons: [...holdReasons].sort(),
    dependencies,
  });
}

export function evaluateReleaseVersionCurrentness(resolution, currentDependencies) {
  const normalized = validateReleaseVersionResolution(resolution);
  if (!Array.isArray(currentDependencies)) fail('currentness.dependencies');
  const current = new Map();
  for (const dependency of currentDependencies) {
    validateDependency(dependency);
    if (current.has(dependency.kind)) fail('currentness.dependency-duplicate');
    current.set(dependency.kind, dependency.digest);
  }
  const prior = new Map(normalized.dependencies.map(({kind, digest: value}) => [kind, value]));
  const changedDependencies = [...new Set([...prior.keys(), ...current.keys()])]
    .filter((kind) => prior.get(kind) !== current.get(kind))
    .sort();
  return canonicalize({
    format: RELEASE_VERSION_CURRENTNESS_FORMAT,
    version: RELEASE_VERSION_CONTRACT_VERSION,
    resolutionDigest: digestReleaseVersionRecord(normalized),
    status: changedDependencies.length === 0 ? 'current' : 'stale',
    changedDependencies,
  });
}

export function isExactSemanticVersion(value) { return typeof value === 'string' && VERSION.test(value); }
