/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSuiteCheckpoint, claimIdentityKey, computeClaimDigest, createStoreManifest, evaluateExpectationSet,
} from '@lindemannrock/pcw-suite-store';
import {certificateLines} from '../src/format.mjs';
import {certificateImpact} from '../src/status-cli.mjs';

function review(path) {
  const digest = 'sha256:' + 'a'.repeat(64);
  const state = {
    manifest: createStoreManifest('areas'), eventCount: 88, ledgerHeadDigest: digest,
    targetHeads: new Map(['app', 'base'].map(targetId => [targetId, {
      targetId, snapshot: 'snapshot:' + targetId, transitionDigest: digest,
    }])),
    claimHeads: new Map(), runHeads: new Map(),
    targetTransitions: new Map([['base', [{baselineSnapshot: 'snapshot:old', resultSnapshot: 'snapshot:base',
      changes: [{action: 'modify', path}], transitionDigest: digest}]]]),
  };
  const expectations = [];
  const details = [];
  // The expectation contract orders IDs lexically (A1, A10, ...).
  for (const n of Array.from({length: 85}, (_, index) => index + 1).sort()) {
    const claimId = 'A' + n;
    const identity = {targetId: 'app', workflowId: 'audit', claimId};
    const dependencies = [{targetId: 'app', sourceSnapshot: 'snapshot:app',
      selectors: [{kind: 'glob', value: 'src/' + claimId + '/**'}]}];
    if ([12, 34, 67].includes(n)) dependencies.push({targetId: 'base', sourceSnapshot: 'snapshot:old',
      selectors: [{kind: 'glob', value: 'export/**'}]});
    const claim = {
      format: 'proof-carrying-workflows.suite-claim', version: '2', state: 'current',
      subject: {targetId: 'app', snapshot: 'snapshot:app'}, workflowId: 'audit', claimId,
      basis: {authorityDigest: digest, recordInputs: [{id: 'scope', digest}],
        evidence: [{id: 'review', digest}], supportingRun: null},
      dependencies, previousClaimDigest: null,
    };
    state.claimHeads.set(claimIdentityKey(identity), {...identity, claim, claimDigest: computeClaimDigest(claim)});
    expectations.push(identity);
    details.push({dependencies});
  }
  const evaluation = evaluateExpectationSet({
    format: 'proof-carrying-workflows.suite-expectation-set', version: '2', expectationSetId: 'areas',
    checkpointDigest: buildSuiteCheckpoint(state).digest, expectations,
  }, state);
  return (status = 'matched') => certificateImpact(evaluation, details,
    [{targetId: 'app', status: 'matched'}, {targetId: 'base', status}]);
}

test('only three of 85 area certificates depend on the changed export helper', () => {
  const impact = review('export/helper.js')();
  assert.deepEqual(impact.counts, {matched: 82, recheck: 3, hold: 0, unchecked: 0});
  assert.deepEqual(impact.areas.filter(x => x.status === 'recheck').map(x => x.claimId), ['A12', 'A34', 'A67']);
  assert.match(certificateLines(impact).join('\n'), /A12.*base "export\/helper.js".*A34.*A67/);
  const expanded = certificateLines(impact, true);
  assert.equal(expanded.filter(line => line.startsWith('  app/audit/')).length, 85);
  assert.ok(expanded.includes('  app/audit/A85'));
  const pending = review('export/helper.js')('dirty').areas.find(area => area.claimId === 'A12');
  assert.equal(pending.status, 'recheck');
  assert.deepEqual(pending.blockers, [{targetId: 'base', reason: 'dirty'}]);
});

test('an observed guide edit preserves all areas while an unresolved Base checkout holds its consumers', () => {
  const impact = review('guide.md');
  assert.equal(impact().counts.matched, 85);
  for (const reason of ['dirty', 'changed', 'missing-root', 'unreadable', 'unobserved']) {
    const {counts, areas} = impact(reason);
    assert.deepEqual(counts, {matched: 82, recheck: 0, hold: 3, unchecked: 0});
    assert.deepEqual(areas.filter(x => x.status === 'hold').map(x => x.claimId), ['A12', 'A34', 'A67']);
    assert.deepEqual(areas.find(x => x.claimId === 'A12').blockers, [{targetId: 'base', reason}]);
  }
});

test('project summaries disclose manifest gaps without changing recorded decisions', async () => {
  const {suiteLines} = await import('../src/project.mjs');
  const suite = {
    certificates: {counts: {matched: 1, hold: 0, unchecked: 0, recheck: 0},
      areas: [{targetId: 'app', workflowId: 'audit', claimId: 'A1', status: 'matched', recorded: 'current', blockers: []}]},
    evaluation: {status: 'current'}, liveTargets: 'matched',
    dependencyReview: {status: 'unchecked'},
  };
  assert.match(suiteLines(suite).join('\n'), /unchecked\. Verify external dependencies/);
  suite.dependencyReview = {status: 'no-warnings', mappedTargets: ['app'], reviews: [
    {targetId: 'app', workflowId: 'audit', claimId: 'A1', warnings: [], unmapped: 2,
      inputs: [{file: 'package.json', selected: false}]},
  ]};
  const text = suiteLines(suite).join('\n');
  assert.match(text, /direct npm and Composer declarations only/);
  assert.match(text, /app\/audit\/A1: unmapped declarations: 2/);
  assert.match(text, /outside subject selectors: package.json/);
  assert.match(text, /1 matched/);
});
