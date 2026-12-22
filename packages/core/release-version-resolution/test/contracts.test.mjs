/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createReleaseVersionResolution,
  createReleaseVersionStrategyDiscovery,
  digestReleaseVersionRecord,
  evaluateReleaseVersionCurrentness,
  validateReleaseVersionStrategySelection,
} from '../src/index.mjs';

const sha = (value) => `sha256:${String(value).repeat(64).slice(0, 64)}`;
const selection = {format: 'proof-carrying-workflows.release-version-strategy-selection', version: '1', id: 'manual', strategyId: 'manual', adapter: {id: 'owner-record', version: '1'}, component: 'package'};
const candidate = {format: 'proof-carrying-workflows.release-version-candidate', version: '1', currentVersion: '5.15.0', releaseBoundary: {revision: 'base', snapshot: 'tree:base'}, candidateSnapshot: {revision: 'head', tree: 'tree:head', workingStateDigest: sha('a')}, commitRange: {count: 1, digest: sha('b'), commits: [{id: 'commit', parentIds: ['base'], messageDigest: sha('c')}]}, dependencies: [{kind: 'version-policy', digest: sha('d')}]};

test('manual and custom strategies use the generic contract', () => {
  const normalized = validateReleaseVersionStrategySelection(selection);
  const resolution = createReleaseVersionResolution({id: 'manual-result', selection: normalized, candidate, status: 'resolved', authority: 'authoritative', resolvedVersion: '5.16.0', evidence: {kind: 'owner-version-record', digest: sha('e')}});
  assert.equal(resolution.resolvedVersion, '5.16.0');
  assert.equal(resolution.selection.strategyId, 'manual');
});

test('discovery observes but never selects authority', () => {
  const one = createReleaseVersionStrategyDiscovery([{kind: 'configuration', path: 'release.json', strategyIds: ['system-a'], digest: sha('f')}]);
  assert.deepEqual({status: one.status, authority: one.authority, reason: one.reason}, {status: 'hold', authority: 'observation-only', reason: 'adopter-selection-required'});
  const conflict = createReleaseVersionStrategyDiscovery([{kind: 'configuration', path: 'a.json', strategyIds: ['system-a'], digest: sha('a')}, {kind: 'configuration', path: 'b.json', strategyIds: ['system-b'], digest: sha('b')}]);
  assert.equal(conflict.reason, 'ambiguous-or-conflicting-signals');
});

test('a changed dependency digest makes a retained resolution stale', () => {
  const resolution = createReleaseVersionResolution({id: 'manual-result', selection, candidate, status: 'resolved', authority: 'projected', resolvedVersion: '5.15.1', evidence: {kind: 'tool-projection', digest: sha('e')}});
  const current = resolution.dependencies.map((item) => ({...item}));
  assert.equal(evaluateReleaseVersionCurrentness(resolution, current).status, 'current');
  current.find(({kind}) => kind === 'candidate').digest = digestReleaseVersionRecord({...candidate, currentVersion: '5.14.0'});
  assert.deepEqual(evaluateReleaseVersionCurrentness(resolution, current).changedDependencies, ['candidate']);
});

test('a missing dependency makes a retained resolution stale', () => {
  const resolution = createReleaseVersionResolution({id: 'manual-result', selection, candidate, status: 'resolved', authority: 'projected', resolvedVersion: '5.15.1', evidence: {kind: 'tool-projection', digest: sha('e')}});
  const current = resolution.dependencies.filter(({kind}) => kind !== 'candidate-tree');
  assert.deepEqual(evaluateReleaseVersionCurrentness(resolution, current).changedDependencies, ['candidate-tree']);
});

test('an additional dependency makes a retained resolution stale', () => {
  const resolution = createReleaseVersionResolution({id: 'manual-result', selection, candidate, status: 'resolved', authority: 'projected', resolvedVersion: '5.15.1', evidence: {kind: 'tool-projection', digest: sha('e')}});
  const current = [...resolution.dependencies, {kind: 'newly-bound-input', digest: sha('a')}];
  assert.deepEqual(evaluateReleaseVersionCurrentness(resolution, current).changedDependencies, ['newly-bound-input']);
});

test('dependency input order is semantically irrelevant to currentness', () => {
  const resolution = createReleaseVersionResolution({id: 'manual-result', selection, candidate, status: 'resolved', authority: 'projected', resolvedVersion: '5.15.1', evidence: {kind: 'tool-projection', digest: sha('e')}});
  assert.equal(evaluateReleaseVersionCurrentness(resolution, [...resolution.dependencies].reverse()).status, 'current');
});

test('duplicate current dependency kinds are rejected', () => {
  const resolution = createReleaseVersionResolution({id: 'manual-result', selection, candidate, status: 'resolved', authority: 'projected', resolvedVersion: '5.15.1', evidence: {kind: 'tool-projection', digest: sha('e')}});
  assert.throws(() => evaluateReleaseVersionCurrentness(resolution, [...resolution.dependencies, {...resolution.dependencies[0]}]), {code: 'currentness.dependency-duplicate'});
});
