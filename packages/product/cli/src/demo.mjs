/** @copyright Copyright (c) 2026 LindemannRock */
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {
  buildSuiteCheckpoint, claimIdentityKey, computeClaimDigest, createStoreManifest, evaluateExpectationSet,
} from '@proof-carrying-workflows/suite-store';

// Synthetic inputs to the same evaluator used by status. No real ledger or authority.
function scenario(targetId, shared = true) {
  const digest = 'sha256:' + 'a'.repeat(64);
  const identity = {targetId, workflowId: 'review', claimId: 'behavior'};
  const selector = {kind: 'glob', value: 'src/**'};
  const claim = {
    format: 'proof-carrying-workflows.suite-claim', version: '2', state: 'current',
    subject: {targetId, snapshot: 'snapshot:app'}, workflowId: identity.workflowId, claimId: identity.claimId,
    basis: {authorityDigest: digest, recordInputs: [{id: 'scope', digest}], evidence: [{id: 'review', digest}], supportingRun: null},
    dependencies: [
      ...(shared ? [{targetId: 'base', sourceSnapshot: 'snapshot:start', selectors: [selector]}] : []),
      {targetId, sourceSnapshot: 'snapshot:app', selectors: [selector]},
    ], previousClaimDigest: null,
  };
  const transitions = [];
  const state = {
    manifest: createStoreManifest('demo'), eventCount: 3, ledgerHeadDigest: digest,
    targetHeads: new Map([[targetId, {...claim.subject, transitionDigest: digest}]]),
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
  return {selector, identity, change};
}

function example() {
  const {selector, identity, change} = scenario('consumer');
  return {
    kind: 'demo', synthetic: true, liveTargets: 'unchecked', selector, identity,
    steps: [change('snapshot:start', 'snapshot:docs', 'README.md'), change('snapshot:docs', 'snapshot:source', 'src/shared.mjs')],
  };
}

export const shopIntro = [
  'A customer buys a $20 item. At 5% tax, checkout and the receipt both show $21.',
  'Three reviews passed: checkout total, receipt total and product search.',
  'Checkout and receipts use the same tax code. Search only uses the catalog.',
  'Try a change below. Nothing in your project is read or changed by the simulation.',
];

export const changes = [
  {label: 'Fix a typo in the tax guide', path: 'README.md'},
  {label: 'Change the tax rate from 5% to 6%', path: 'src/rate.js'},
];

export function shopReview(path) {
  // Each choice starts from the same reviewed shop, not the previous experiment.
  return ['checkout', 'receipt', 'search'].map((name, index) => {
    const review = scenario(name, name !== 'search');
    return {label: ['Checkout total', 'Receipt total', 'Product search'][index],
      ...review.change('snapshot:start', 'snapshot:edit', path)};
  });
}

export function explain(path) {
  const rows = shopReview(path);
  const affected = rows.filter(row => row.status === 'invalidated');
  const lines = rows.map(row => (row.status === 'current' ? '✓  Still valid   ' : '↻  Check again   ') + row.label);
  const reason = affected.length
    ? ['The tax code changed. The old $21 checks no longer prove the totals.',
      'Next: verify checkout and the receipt both show $21.20. Search needs no repeat review.']
    : ['Only the guide changed. None of these reviews depend on the guide.',
      'Next: keep all three results. No repeat review needed.'];
  return ['Shared tax package  /  ' + path, '', ...lines, '', ...reason].join('\n');
}

export function runDemo(argv, io) {
  const json = argv.includes('--json');
  if (argv.length !== Number(json)) {
    if (json) io.stdout.write(stableStringify({ok: false, error: {code: 'demo.usage'}}));
    else io.stderr.write('Usage: pcw demo [--json]\n');
    return 2;
  }
  if (json) io.stdout.write(stableStringify({ok: true, result: example()}));
  else io.stdout.write([
    'PCW demo — synthetic data only.',
    ...shopIntro.slice(0, 3),
    ...changes.map(({label, path}) => '\n' + label + '\n' + explain(path)),
    '\nPCW checks which results still apply. It did not run the shop tests.',
    '',
  ].join('\n'));
  return 0;
}
