/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateAdoptionReadiness,
  recoverAdoptionReadiness,
  serializeAdoptionReadiness,
  validateAdoptionReadinessTransition,
  validateAdoptionReadinessRecord,
} from '../src/index.mjs';

const digest = (character) => `sha256:${character.repeat(64)}`;

function transition(id, fromStatus, toStatus) {
  return {id, fromStatus, toStatus, authorityReference: 'external-owner-authority', evidenceIds: []};
}

function item({id, requirementClass, blockingPhase}) {
  const seeded = transition(`${id}-seeded`, null, 'queued');
  return {
    id,
    title: id === 'activation-work' ? 'Activation work' : 'Public product work',
    owner: {domain: 'adoption', workflowId: null},
    status: 'queued',
    requirementClass,
    reason: 'A durable reason for this synthetic contract fixture.',
    sourceEvidence: [{
      id: `${id}-source`,
      state: 'verified',
      snapshotId: 'source-snapshot',
      description: 'Synthetic source evidence.',
    }],
    requiredScope: ['Complete the bounded synthetic scope.'],
    explicitExclusions: ['Do not broaden the synthetic scope.'],
    dependencies: [],
    requiredAuthority: ['external-independent-validator', 'external-owner-authority'],
    blockingPhase,
    resolution: {
      criteria: ['Exact result evidence is retained.'],
      evidence: [],
      independentValidation: {
        required: true,
        status: 'pending',
        authorityReference: 'external-independent-validator',
        evidence: [],
      },
    },
    supersededBy: null,
    grantsAuthority: false,
    writableBatch: null,
    transitionHistory: [seeded],
    lastAcceptedTransition: seeded,
  };
}

function fixture() {
  const created = {
    id: 'record-seeded',
    type: 'record-created',
    fromPhase: null,
    toPhase: 'parked / pre-activation',
    authorityReference: 'external-owner-authority',
    evidenceIds: ['parked-snapshot', 'source-snapshot'],
  };
  return {
    format: 'proof-carrying-workflows.adoption-readiness',
    version: '1',
    adoption: {
      id: 'example-adoption',
      canonicalRecordPath: '.pcw/adoption-readiness.json',
      owner: 'adopter',
      authorityScope: 'cross-workflow-pre-activation-work-queue',
      soleCanonicalQueue: true,
      grantsAuthority: false,
      mayWriteLifecycleRecords: false,
      mayActivate: false,
    },
    target: {
      installation: {id: 'example-installation', path: '.pcw/installation.json', digest: digest('a')},
      profile: {id: 'example-profile', adoptionPath: '.pcw/profile.json', digest: digest('b')},
    },
    phase: {adoption: 'parked', activation: 'pre-activation'},
    snapshots: {
      source: {
        id: 'source-snapshot', repositoryId: 'pcw-source', kind: 'git-commit',
        value: `git-commit:sha1:${'1'.repeat(40)}`, scope: ['source'],
      },
      parkedAdoption: {
        id: 'parked-snapshot', repositoryId: 'adopter-suite', kind: 'git-commit',
        value: `git-commit:sha1:${'2'.repeat(40)}`, scope: ['.pcw'],
      },
    },
    externalPrerequisite: {
      status: 'unmet',
      description: 'External work remains in progress.',
      resolutionCriterion: 'The owner supplies an explicit freeze declaration.',
    },
    activation: {ready: false, status: 'NO', blockingItemIds: ['activation-work']},
    items: [
      item({id: 'activation-work', requirementClass: 'required-before-activation', blockingPhase: 'internal-activation'}),
      item({id: 'public-work', requirementClass: 'required-before-public-product-release', blockingPhase: 'public-product-release'}),
    ],
    constraints: [{id: 'advanced-boundary', title: 'Advanced boundary', statements: ['Preserve bounded advanced work.']}],
    history: [created],
    lastAcceptedTransition: created,
    nextAction: {
      id: 'owner-freezes-authority',
      actor: 'owner',
      action: 'Freeze the live authority.',
      prerequisite: 'External work is complete.',
      targetItemId: 'activation-work',
      authorityRequired: 'external-owner-authority',
    },
    recovery: {
      canonicalSource: '.pcw/adoption-readiness.json',
      instruction: 'Reload the canonical record and stop closed on disagreement.',
      chatHistoryRequired: false,
      unknownOrContradictoryState: 'stop-closed',
    },
  };
}

function observations(record) {
  return {
    installationDigest: record.target.installation.digest,
    profileDigest: record.target.profile.digest,
    sourceSnapshot: record.snapshots.source.value,
    parkedAdoptionSnapshot: record.snapshots.parkedAdoption.value,
  };
}

function appendRecordTransition(record, id = 'record-update-accepted') {
  const entry = {
    id,
    type: 'record-updated',
    fromPhase: `${record.phase.adoption} / ${record.phase.activation}`,
    toPhase: `${record.phase.adoption} / ${record.phase.activation}`,
    authorityReference: record.nextAction.authorityRequired,
    evidenceIds: [],
  };
  record.history.push(entry);
  record.lastAcceptedTransition = entry;
}

function appendStatus(record, itemId, toStatus) {
  const target = record.items.find(({id}) => id === itemId);
  const entry = transition(`${itemId}-${target.transitionHistory.length + 1}`, target.status, toStatus);
  target.status = toStatus;
  target.transitionHistory.push(entry);
  target.lastAcceptedTransition = entry;
}

function completeActivation(record, {withIndependentValidation = true} = {}) {
  appendStatus(record, 'activation-work', 'approved');
  appendStatus(record, 'activation-work', 'running');
  const target = record.items[0];
  target.resolution.evidence = [{id: 'result-evidence', digest: digest('c'), description: 'Exact result evidence.'}];
  if (withIndependentValidation) {
    target.resolution.independentValidation = {
      required: true,
      status: 'accepted',
      authorityReference: 'external-independent-validator',
      evidence: [{id: 'validator-evidence', digest: digest('d'), description: 'Independent acceptance evidence.'}],
    };
  }
  appendStatus(record, 'activation-work', 'complete');
  record.items[0].lastAcceptedTransition.evidenceIds = withIndependentValidation
    ? ['result-evidence', 'validator-evidence']
    : ['result-evidence'];
  record.activation.blockingItemIds = [];
  record.externalPrerequisite.status = 'met';
  record.activation.ready = true;
  record.activation.status = 'YES';
}

function reverseObjectKeys(value) {
  if (Array.isArray(value)) return value.map(reverseObjectKeys);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).reverse().map(([key, entry]) => [key, reverseObjectKeys(entry)]));
  }
  return value;
}

test('a strict canonical record evaluates queued mandatory work as not ready', () => {
  const record = fixture();
  assert.doesNotThrow(() => validateAdoptionReadinessRecord(record, {recordPath: '.pcw/adoption-readiness.json'}));
  assert.deepEqual(evaluateAdoptionReadiness(record).blockingItemIds, ['activation-work']);
  assert.match(evaluateAdoptionReadiness(record).status, /^Ready for activation: NO/u);
  assert.throws(() => validateAdoptionReadinessRecord(record, {recordPath: '.pcw/another.json'}), {code: 'record.canonical-location'});
});

test('duplicate item IDs, unknown statuses, and unknown requirement classes fail closed', () => {
  const duplicate = fixture();
  duplicate.items[1].id = 'activation-work';
  assert.throws(() => validateAdoptionReadinessRecord(duplicate), {code: 'record.item-duplicate'});

  const status = fixture();
  status.items[0].status = 'noticed';
  assert.throws(() => validateAdoptionReadinessRecord(status), {code: 'item.status'});

  const requirement = fixture();
  requirement.items[0].requirementClass = 'important-someday';
  assert.throws(() => validateAdoptionReadinessRecord(requirement), {code: 'item.requirement-class'});
});

test('completion requires exact resolution evidence and applicable independent validation', () => {
  const noEvidence = fixture();
  appendStatus(noEvidence, 'activation-work', 'approved');
  appendStatus(noEvidence, 'activation-work', 'running');
  appendStatus(noEvidence, 'activation-work', 'complete');
  noEvidence.activation.blockingItemIds = [];
  assert.throws(() => validateAdoptionReadinessRecord(noEvidence), {code: 'item.complete-evidence-required'});

  const noIndependentValidation = fixture();
  completeActivation(noIndependentValidation, {withIndependentValidation: false});
  assert.throws(() => validateAdoptionReadinessRecord(noIndependentValidation), {code: 'item.complete-independent-validation-required'});

  const accepted = fixture();
  completeActivation(accepted);
  assert.equal(evaluateAdoptionReadiness(accepted).readyForActivation, true);

  const selfAccepted = fixture();
  completeActivation(selfAccepted);
  selfAccepted.items[0].resolution.independentValidation.authorityReference = 'external-owner-authority';
  assert.throws(() => validateAdoptionReadinessRecord(selfAccepted), {code: 'item.complete-self-acceptance'});
});

test('queued, running, and blocked mandatory items prevent activation', () => {
  for (const status of ['queued', 'running', 'blocked']) {
    const record = fixture();
    if (status !== 'queued') {
      appendStatus(record, 'activation-work', 'approved');
      appendStatus(record, 'activation-work', status);
    }
    assert.equal(evaluateAdoptionReadiness(record).readyForActivation, false);
    assert.deepEqual(evaluateAdoptionReadiness(record).blockingItemIds, ['activation-work']);
  }
});

test('public-product-only work stays visible without blocking internal activation', () => {
  const record = fixture();
  completeActivation(record);
  const result = evaluateAdoptionReadiness(record);
  assert.equal(result.readyForActivation, true);
  assert.deepEqual(result.blockingItemIds, []);
  assert.equal(record.items.find(({id}) => id === 'public-work').status, 'queued');
});

test('an adoption item cannot grant or cite its own authority', () => {
  const selfAuthority = fixture();
  selfAuthority.items[0].requiredAuthority = ['activation-work'];
  assert.throws(() => validateAdoptionReadinessRecord(selfAuthority), {code: 'item.self-authority'});

  const grantsAuthority = fixture();
  grantsAuthority.items[0].grantsAuthority = true;
  assert.throws(() => validateAdoptionReadinessRecord(grantsAuthority), {code: 'item.grants-authority'});

  const transitionAuthority = fixture();
  appendStatus(transitionAuthority, 'activation-work', 'approved');
  transitionAuthority.items[0].transitionHistory[1].authorityReference = 'activation-work';
  transitionAuthority.items[0].lastAcceptedTransition.authorityReference = 'activation-work';
  assert.throws(() => validateAdoptionReadinessRecord(transitionAuthority), {code: 'item.self-authority'});

  const noticed = fixture();
  appendStatus(noticed, 'activation-work', 'approved');
  noticed.items[0].transitionHistory[1].authorityReference = 'worker-noticed-item';
  noticed.items[0].lastAcceptedTransition.authorityReference = 'worker-noticed-item';
  assert.throws(() => validateAdoptionReadinessRecord(noticed), {code: 'item.transition-authority'});

  const writable = fixture();
  appendStatus(writable, 'activation-work', 'approved');
  writable.items[0].writableBatch = {
    leaseId: 'self-issued-lease',
    targetWorktreeId: 'target-worktree',
    authorityReference: 'activation-work',
  };
  assert.throws(() => validateAdoptionReadinessRecord(writable), {code: 'item.self-authority'});

  const unretainedEvidence = fixture();
  unretainedEvidence.items[0].transitionHistory[0].evidenceIds = ['invented-evidence'];
  unretainedEvidence.items[0].lastAcceptedTransition.evidenceIds = ['invented-evidence'];
  assert.throws(() => validateAdoptionReadinessRecord(unretainedEvidence), {code: 'item.transition-evidence'});
});

test('the record requires exactly one structured global next action', () => {
  const missing = fixture();
  delete missing.nextAction;
  assert.throws(() => validateAdoptionReadinessRecord(missing), {code: 'record.invalid'});

  const competing = fixture();
  competing.nextAction = [competing.nextAction, competing.nextAction];
  assert.throws(() => validateAdoptionReadinessRecord(competing), {code: 'record.next-action'});
});

test('recovery reconstructs the same phase and next action without chat history', () => {
  const record = fixture();
  const before = recoverAdoptionReadiness(record, {observations: observations(record)});
  const reloaded = JSON.parse(JSON.stringify(record));
  const after = recoverAdoptionReadiness(reloaded, {observations: observations(reloaded)});
  assert.deepEqual(after, before);
  assert.deepEqual(after.phase, {adoption: 'parked', activation: 'pre-activation'});
  assert.deepEqual(after.nextAction, record.nextAction);
  assert.equal(record.recovery.chatHistoryRequired, false);

  assert.throws(() => recoverAdoptionReadiness(record), {code: 'record.recovery-observations-required'});
  const stale = observations(record);
  stale.installationDigest = digest('f');
  assert.throws(
    () => recoverAdoptionReadiness(record, {observations: stale}),
    {code: 'record.recovery-stale-observation'},
  );
});

test('the record cannot rewrite lifecycle records or activate PCW', () => {
  const activation = fixture();
  activation.adoption.mayActivate = true;
  assert.throws(() => validateAdoptionReadinessRecord(activation), {code: 'record.authority-boundary'});

  const lifecycle = fixture();
  lifecycle.adoption.mayWriteLifecycleRecords = true;
  assert.throws(() => validateAdoptionReadinessRecord(lifecycle), {code: 'record.authority-boundary'});
});

test('serialization is deterministic across object insertion order', () => {
  const record = fixture();
  assert.equal(serializeAdoptionReadiness(record), serializeAdoptionReadiness(reverseObjectKeys(record)));
  assert.equal(serializeAdoptionReadiness(record), serializeAdoptionReadiness(record));
});

test('portable records reject private absolute paths', () => {
  const unix = fixture();
  unix.items[0].reason = 'Read /Users/example/private.txt before continuing.';
  assert.throws(() => validateAdoptionReadinessRecord(unix), {code: 'record.private-absolute-path'});

  const windows = fixture();
  windows.items[0].reason = 'Read C:\\Users\\example\\private.txt before continuing.';
  assert.throws(() => validateAdoptionReadinessRecord(windows), {code: 'record.private-absolute-path'});

  for (const privatePath of ['/root/secret.txt', '/opt/company/private.txt', '/srv/internal/state.json']) {
    const genericUnix = fixture();
    genericUnix.items[0].reason = `Read ${privatePath} before continuing.`;
    assert.throws(() => validateAdoptionReadinessRecord(genericUnix), {code: 'record.private-absolute-path'});
  }
  for (const embeddedPath of ['path=/root/secret.txt', 'path=C:\\Users\\example\\secret.txt', 'path=\\\\server\\share']) {
    const embedded = fixture();
    embedded.items[0].reason = `Inspect ${embeddedPath} before continuing.`;
    assert.throws(() => validateAdoptionReadinessRecord(embedded), {code: 'record.private-absolute-path'});
  }
  for (const delimitedPath of [
    '`/root/secret.txt`',
    '</root/secret.txt>',
    '|C:\\Users\\example\\secret.txt',
    '@\\\\server\\private',
  ]) {
    const delimited = fixture();
    delimited.items[0].reason = `Inspect ${delimitedPath} before continuing.`;
    assert.throws(() => validateAdoptionReadinessRecord(delimited), {code: 'record.private-absolute-path'});
  }
});

test('an unmet external prerequisite cannot produce an empty not-ready reason', () => {
  const record = fixture();
  completeActivation(record);
  record.externalPrerequisite.status = 'unmet';
  record.activation.ready = false;
  record.activation.status = 'NO';
  assert.throws(() => validateAdoptionReadinessRecord(record), {code: 'record.external-prerequisite-state'});
});

test('dependency graphs must be complete and non-circular', () => {
  const missing = fixture();
  missing.items[0].dependencies = ['missing-item'];
  assert.throws(() => validateAdoptionReadinessRecord(missing), {code: 'item.dependency'});

  const circular = fixture();
  circular.items[0].dependencies = ['public-work'];
  circular.items[1].dependencies = ['activation-work'];
  assert.throws(() => validateAdoptionReadinessRecord(circular), {code: 'item.dependency-cycle'});

  const supersession = fixture();
  const replacement = structuredClone(supersession.items[0]);
  replacement.id = 'activation-work-two';
  replacement.title = 'Second activation work';
  replacement.sourceEvidence[0].id = 'activation-work-two-source';
  replacement.requiredAuthority = ['external-independent-validator', 'external-owner-authority'];
  replacement.transitionHistory = [transition('activation-work-two-seeded', null, 'queued')];
  replacement.lastAcceptedTransition = replacement.transitionHistory[0];
  supersession.items.push(replacement);
  supersession.items.sort((left, right) => left.id.localeCompare(right.id));
  supersession.activation.blockingItemIds = ['activation-work', 'activation-work-two'];
  for (const [itemId, replacementId] of [
    ['activation-work', 'activation-work-two'],
    ['activation-work-two', 'activation-work'],
  ]) {
    appendStatus(supersession, itemId, 'superseded');
    supersession.items.find(({id}) => id === itemId).supersededBy = replacementId;
  }
  supersession.activation.blockingItemIds = [];
  assert.throws(() => validateAdoptionReadinessRecord(supersession), {code: 'item.supersession-cycle'});

  const unresolved = fixture();
  unresolved.items[1].dependencies = ['activation-work'];
  appendStatus(unresolved, 'public-work', 'approved');
  appendStatus(unresolved, 'public-work', 'running');
  assert.throws(() => validateAdoptionReadinessRecord(unresolved), {code: 'item.dependency-unresolved'});
});

test('at most one adoption item may own a writable batch in one target worktree', () => {
  const record = fixture();
  for (const target of record.items) {
    appendStatus(record, target.id, 'approved');
    target.writableBatch = {
      leaseId: `${target.id}-lease`,
      targetWorktreeId: 'same-worktree',
      authorityReference: 'external-owner-authority',
    };
  }
  assert.throws(() => validateAdoptionReadinessRecord(record), {code: 'record.writable-batch-conflict'});
});

test('accepted record and item history is append-only across durable transitions', () => {
  const previous = fixture();
  previous.items[0].dependencies = ['public-work'];
  appendStatus(previous, 'activation-work', 'approved');
  appendStatus(previous, 'activation-work', 'blocked');

  const current = structuredClone(previous);
  appendStatus(current, 'activation-work', 'approved');
  appendRecordTransition(current);
  assert.doesNotThrow(() => validateAdoptionReadinessTransition(previous, current));

  const rewritten = structuredClone(current);
  rewritten.items[0].transitionHistory[1].id = 'rewritten-approval';
  assert.doesNotThrow(() => validateAdoptionReadinessRecord(rewritten));
  assert.throws(
    () => validateAdoptionReadinessTransition(previous, rewritten),
    {code: 'record.item-history-not-append-only'},
  );

  const removed = structuredClone(current);
  removed.items = removed.items.filter(({id}) => id !== 'activation-work');
  removed.activation.blockingItemIds = [];
  removed.externalPrerequisite.status = 'met';
  removed.activation.ready = true;
  removed.activation.status = 'YES';
  removed.nextAction.targetItemId = 'public-work';
  assert.doesNotThrow(() => validateAdoptionReadinessRecord(removed));
  assert.throws(
    () => validateAdoptionReadinessTransition(previous, removed),
    {code: 'record.item-history-removed'},
  );

  for (const [rewrite, expectedCode] of [
    [(record) => {
      record.items[0].requirementClass = 'optional/future';
      record.items[0].blockingPhase = 'future';
      record.activation.blockingItemIds = [];
      record.externalPrerequisite.status = 'met';
      record.activation.ready = true;
      record.activation.status = 'YES';
    }, 'record.item-policy-rewritten'],
    [(record) => { record.items[0].dependencies = []; }, 'record.item-policy-rewritten'],
    [(record) => { record.items[0].requiredAuthority = ['replacement-authority']; }, 'item.independent-validation-authority'],
    [(record) => {
      record.items[0].resolution.independentValidation.required = false;
      record.items[0].resolution.independentValidation.authorityReference = null;
    }, 'record.item-policy-rewritten'],
    [(record) => {
      record.items[0].resolution.independentValidation.authorityReference = 'external-owner-authority';
    }, 'record.item-policy-rewritten'],
  ]) {
    const policyRewrite = structuredClone(current);
    rewrite(policyRewrite);
    assert.throws(
      () => validateAdoptionReadinessTransition(current, policyRewrite),
      {code: expectedCode},
    );
  }

  const targetRewrite = structuredClone(current);
  targetRewrite.target.installation.digest = digest('e');
  assert.throws(
    () => validateAdoptionReadinessTransition(current, targetRewrite),
    {code: 'record.transition-required'},
  );

  const acceptedTargetRebind = structuredClone(targetRewrite);
  appendRecordTransition(acceptedTargetRebind, 'target-rebind-accepted');
  assert.doesNotThrow(() => validateAdoptionReadinessTransition(current, acceptedTargetRebind));
});

test('owner-authorized queue intake appends queued work without consuming or rewriting the next action', () => {
  const previous = fixture();
  const current = structuredClone(previous);
  const queued = item({
    id: 'product-positioning',
    requirementClass: 'required-before-public-product-release',
    blockingPhase: 'public-product-release',
  });
  queued.transitionHistory[0].authorityReference = 'explicit-owner-queue-intake';
  queued.transitionHistory[0].evidenceIds = ['product-positioning-source'];
  queued.lastAcceptedTransition = structuredClone(queued.transitionHistory[0]);
  current.items.push(queued);
  current.items.sort((left, right) => left.id.localeCompare(right.id));
  const intake = {
    id: 'product-positioning-queued',
    type: 'items-queued',
    fromPhase: 'parked / pre-activation',
    toPhase: 'parked / pre-activation',
    authorityReference: 'explicit-owner-queue-intake',
    evidenceIds: ['product-positioning-source'],
  };
  current.history.push(intake);
  current.lastAcceptedTransition = intake;

  assert.doesNotThrow(() => validateAdoptionReadinessTransition(previous, current));
  assert.deepEqual(current.nextAction, previous.nextAction);
  assert.deepEqual(current.activation, previous.activation);

  const piggybacked = structuredClone(current);
  piggybacked.externalPrerequisite.description = 'An unrelated semantic change.';
  assert.throws(
    () => validateAdoptionReadinessTransition(previous, piggybacked),
    {code: 'record.transition-authority'},
  );

  const mismatchedAuthority = structuredClone(current);
  const added = mismatchedAuthority.items.find(({id}) => id === 'product-positioning');
  added.transitionHistory[0].authorityReference = 'different-queue-authority';
  added.lastAcceptedTransition.authorityReference = 'different-queue-authority';
  assert.throws(
    () => validateAdoptionReadinessTransition(previous, mismatchedAuthority),
    {code: 'record.transition-authority'},
  );

  const missingEvidence = structuredClone(current);
  missingEvidence.history.at(-1).evidenceIds = [];
  missingEvidence.lastAcceptedTransition.evidenceIds = [];
  assert.throws(
    () => validateAdoptionReadinessTransition(previous, missingEvidence),
    {code: 'record.transition-authority'},
  );

  const preapproved = structuredClone(current);
  appendStatus(preapproved, 'product-positioning', 'approved');
  assert.throws(
    () => validateAdoptionReadinessTransition(previous, preapproved),
    {code: 'record.transition-authority'},
  );
});
