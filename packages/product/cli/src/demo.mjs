/** @copyright Copyright (c) 2026 LindemannRock */
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {
  buildSuiteCheckpoint, claimIdentityKey, computeClaimDigest, createStoreManifest, evaluateExpectationSet,
} from '@proof-carrying-workflows/suite-store';

// Synthetic inputs to the same evaluator used by status. No real ledger or authority.
function example() {
  const digest = 'sha256:' + 'a'.repeat(64);
  const identity = {targetId: 'consumer', workflowId: 'review', claimId: 'behavior'};
  const selector = {kind: 'glob', value: 'src/**'};
  const claim = {
    format: 'proof-carrying-workflows.suite-claim', version: '2', state: 'current',
    subject: {targetId: 'consumer', snapshot: 'snapshot:app'}, workflowId: identity.workflowId, claimId: identity.claimId,
    basis: {authorityDigest: digest, recordInputs: [{id: 'scope', digest}], evidence: [{id: 'review', digest}], supportingRun: null},
    dependencies: [
      {targetId: 'base', sourceSnapshot: 'snapshot:start', selectors: [selector]},
      {targetId: 'consumer', sourceSnapshot: 'snapshot:app', selectors: [selector]},
    ], previousClaimDigest: null,
  };
  const transitions = [];
  const state = {
    manifest: createStoreManifest('demo'), eventCount: 3, ledgerHeadDigest: digest,
    targetHeads: new Map([['consumer', {...claim.subject, transitionDigest: digest}]]),
    claimHeads: new Map([[claimIdentityKey(identity), {...identity, claim, claimDigest: computeClaimDigest(claim)}]]),
    runHeads: new Map(), targetTransitions: new Map([['base', transitions]]),
  };
  function change(baselineSnapshot, resultSnapshot, path) {
    transitions.push({baselineSnapshot, resultSnapshot, changes: [{action: 'modify', path}], transitionDigest: digest});
    state.targetHeads.set('base', {targetId: 'base', snapshot: resultSnapshot, transitionDigest: digest});
    state.eventCount++;
    const [row] = evaluateExpectationSet({
      format: 'proof-carrying-workflows.suite-expectation-set', version: '2', expectationSetId: 'demo',
      checkpointDigest: buildSuiteCheckpoint(state).digest, expectations: [identity],
    }, state).results;
    return {path, status: row.status, invalidations: row.invalidations};
  }
  return {
    kind: 'demo', synthetic: true, liveTargets: 'unchecked', selector, identity,
    steps: [change('snapshot:start', 'snapshot:docs', 'README.md'), change('snapshot:docs', 'snapshot:source', 'src/shared.mjs')],
  };
}

export function runDemo(argv, io) {
  const json = argv.includes('--json');
  if (argv.length !== Number(json)) {
    if (json) io.stdout.write(stableStringify({ok: false, error: {code: 'demo.usage'}}));
    else io.stderr.write('Usage: pcw demo [--json]\n');
    return 2;
  }
  const result = example();
  if (json) io.stdout.write(stableStringify({ok: true, result}));
  else io.stdout.write([
    'PCW demo — synthetic data only. No project inspected or changed.',
    'A consumer passed review. Its code stays unchanged, but it depends on ' + result.selector.value + ' in a shared package.',
    ...result.steps.map(step => 'Shared package edits ' + step.path + ' → consumer review: ' + step.status),
    'The second edit matches the dependency. Recheck the affected behavior; invalidated does not mean broken.',
    'For existing records, see pcw status --help.',
    '',
  ].join('\n'));
  return 0;
}
