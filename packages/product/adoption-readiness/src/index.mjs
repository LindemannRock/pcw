/** @copyright Copyright (c) 2026 LindemannRock */
import {compareStrings, stableStringify} from '@proof-carrying-workflows/kernel';

export const ADOPTION_READINESS_FORMAT = 'proof-carrying-workflows.adoption-readiness';
export const ADOPTION_READINESS_VERSION = '1';
export const ADOPTION_ITEM_STATUSES = Object.freeze([
  'queued', 'approved', 'running', 'blocked', 'complete', 'rejected', 'superseded',
]);
export const ADOPTION_REQUIREMENT_CLASSES = Object.freeze([
  'required-before-activation',
  'required-before-public-product-release',
  'optional/future',
]);

const ID_PATTERN = /^[a-z0-9][a-z0-9.-]*$/u;
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/u;
const COMMIT_PATTERN = /^git-commit:sha1:[0-9a-f]{40}$/u;
const SAFE_TEXT = /^[^\u0000-\u001f\u007f]{1,4000}$/u;
const PRIVATE_ABSOLUTE_PATH = /(?:(?<![A-Za-z0-9._/:-])\/(?!\/)[^\s)"'`<>|]+|(?<![A-Za-z0-9._/-])[A-Za-z]:[\\/]|(?<![A-Za-z0-9._/\\-])\\\\[A-Za-z0-9._-])/u;
const TRANSITIONS = Object.freeze({
  queued: ['approved', 'rejected', 'superseded'],
  approved: ['running', 'blocked', 'rejected', 'superseded'],
  running: ['blocked', 'complete'],
  blocked: ['approved', 'running', 'rejected', 'superseded'],
  complete: [],
  rejected: [],
  superseded: [],
});

export class AdoptionReadinessError extends Error {
  constructor(code) {
    super(code);
    this.name = 'AdoptionReadinessError';
    this.code = code;
  }
}

function reject(code) {
  throw new AdoptionReadinessError(code);
}

function exact(value, keys, code) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) reject(code);
  const actual = Object.keys(value).sort(compareStrings);
  const expected = [...keys].sort(compareStrings);
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) reject(code);
}

function text(value, code) {
  if (typeof value !== 'string' || value.trim() !== value || !SAFE_TEXT.test(value)) reject(code);
}

function id(value, code) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) reject(code);
}

function digest(value, code) {
  if (typeof value !== 'string' || !DIGEST_PATTERN.test(value)) reject(code);
}

function portablePath(value, code) {
  text(value, code);
  if (value.startsWith('/') || value.startsWith('\\') || /^[A-Za-z]:/u.test(value) || value.includes('\\')) reject(code);
  const parts = value.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) reject(code);
}

function stringArray(value, code, {allowEmpty = false, identifiers = false, sorted = identifiers} = {}) {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) reject(code);
  for (const entry of value) identifiers ? id(entry, code) : text(entry, code);
  if (new Set(value).size !== value.length) reject(code);
  if (sorted && [...value].sort(compareStrings).some((entry, index) => entry !== value[index])) reject(code);
}

function rejectPrivatePaths(value) {
  if (typeof value === 'string' && PRIVATE_ABSOLUTE_PATH.test(value)) reject('record.private-absolute-path');
  if (Array.isArray(value)) value.forEach(rejectPrivatePaths);
  else if (value !== null && typeof value === 'object') Object.values(value).forEach(rejectPrivatePaths);
}

function validateSnapshot(value) {
  exact(value, ['id', 'repositoryId', 'kind', 'value', 'scope'], 'snapshot.invalid');
  id(value.id, 'snapshot.id');
  id(value.repositoryId, 'snapshot.repository-id');
  if (value.kind !== 'git-commit' || !COMMIT_PATTERN.test(value.value)) reject('snapshot.value');
  stringArray(value.scope, 'snapshot.scope');
}

function validateEvidenceReference(value, code) {
  exact(value, ['id', 'digest', 'description'], code);
  id(value.id, code);
  digest(value.digest, code);
  text(value.description, code);
}

function validateTransition(value, code) {
  exact(value, ['id', 'fromStatus', 'toStatus', 'authorityReference', 'evidenceIds'], code);
  id(value.id, code);
  if (value.fromStatus !== null && !ADOPTION_ITEM_STATUSES.includes(value.fromStatus)) reject(code);
  if (!ADOPTION_ITEM_STATUSES.includes(value.toStatus)) reject(code);
  id(value.authorityReference, code);
  stringArray(value.evidenceIds, code, {allowEmpty: true, identifiers: true});
}

function validateItem(value, snapshotIds) {
  const code = 'item.invalid';
  exact(value, [
    'id', 'title', 'owner', 'status', 'requirementClass', 'reason', 'sourceEvidence',
    'requiredScope', 'explicitExclusions', 'dependencies', 'requiredAuthority',
    'blockingPhase', 'resolution', 'supersededBy', 'grantsAuthority', 'writableBatch',
    'transitionHistory', 'lastAcceptedTransition',
  ], code);
  id(value.id, 'item.id');
  text(value.title, code);
  exact(value.owner, ['domain', 'workflowId'], code);
  id(value.owner.domain, code);
  if (value.owner.workflowId !== null) id(value.owner.workflowId, code);
  if (!ADOPTION_ITEM_STATUSES.includes(value.status)) reject('item.status');
  if (!ADOPTION_REQUIREMENT_CLASSES.includes(value.requirementClass)) reject('item.requirement-class');
  text(value.reason, code);
  if (!Array.isArray(value.sourceEvidence) || value.sourceEvidence.length === 0) reject('item.source-evidence');
  const sourceEvidenceIds = new Set();
  for (const evidence of value.sourceEvidence) {
    exact(evidence, ['id', 'state', 'snapshotId', 'description'], 'item.source-evidence');
    id(evidence.id, 'item.source-evidence');
    if (sourceEvidenceIds.has(evidence.id)) reject('item.source-evidence-duplicate');
    sourceEvidenceIds.add(evidence.id);
    if (!['provisional', 'verified'].includes(evidence.state) || !snapshotIds.has(evidence.snapshotId)) reject('item.source-evidence');
    text(evidence.description, 'item.source-evidence');
  }
  if ([...value.sourceEvidence].sort((left, right) => compareStrings(left.id, right.id)).some((entry, index) => entry.id !== value.sourceEvidence[index].id)) reject('item.source-evidence-order');
  stringArray(value.requiredScope, 'item.required-scope');
  stringArray(value.explicitExclusions, 'item.explicit-exclusions');
  stringArray(value.dependencies, 'item.dependencies', {allowEmpty: true, identifiers: true});
  stringArray(value.requiredAuthority, 'item.required-authority', {identifiers: true});
  if (value.requiredAuthority.includes(value.id) || value.requiredAuthority.includes(`item.${value.id}`)) reject('item.self-authority');
  const expectedPhase = {
    'required-before-activation': 'internal-activation',
    'required-before-public-product-release': 'public-product-release',
    'optional/future': 'future',
  }[value.requirementClass];
  if (value.blockingPhase !== expectedPhase) reject('item.blocking-phase');
  exact(value.resolution, ['criteria', 'evidence', 'independentValidation'], 'item.resolution');
  stringArray(value.resolution.criteria, 'item.resolution-criteria');
  if (!Array.isArray(value.resolution.evidence)) reject('item.resolution-evidence');
  value.resolution.evidence.forEach((entry) => validateEvidenceReference(entry, 'item.resolution-evidence'));
  if (new Set(value.resolution.evidence.map(({id: evidenceId}) => evidenceId)).size !== value.resolution.evidence.length) reject('item.resolution-evidence-duplicate');
  if ([...value.resolution.evidence].sort((left, right) => compareStrings(left.id, right.id)).some((entry, index) => entry.id !== value.resolution.evidence[index].id)) reject('item.resolution-evidence-order');
  exact(value.resolution.independentValidation, ['required', 'status', 'authorityReference', 'evidence'], 'item.independent-validation');
  if (typeof value.resolution.independentValidation.required !== 'boolean') reject('item.independent-validation');
  if (!['pending', 'accepted', 'rejected'].includes(value.resolution.independentValidation.status)) reject('item.independent-validation');
  if (value.resolution.independentValidation.required) {
    id(value.resolution.independentValidation.authorityReference, 'item.independent-validation');
    if (!value.requiredAuthority.includes(value.resolution.independentValidation.authorityReference)) reject('item.independent-validation-authority');
  } else if (value.resolution.independentValidation.authorityReference !== null) reject('item.independent-validation-authority');
  if (!Array.isArray(value.resolution.independentValidation.evidence)) reject('item.independent-validation');
  value.resolution.independentValidation.evidence.forEach((entry) => validateEvidenceReference(entry, 'item.independent-validation'));
  const retainedEvidenceIds = new Set([
    ...value.sourceEvidence.map(({id: evidenceId}) => evidenceId),
    ...value.resolution.evidence.map(({id: evidenceId}) => evidenceId),
    ...value.resolution.independentValidation.evidence.map(({id: evidenceId}) => evidenceId),
  ]);
  if (value.status === 'complete') {
    if (value.resolution.evidence.length === 0) reject('item.complete-evidence-required');
    if (value.resolution.independentValidation.required && (value.resolution.independentValidation.status !== 'accepted' || value.resolution.independentValidation.evidence.length === 0)) {
      reject('item.complete-independent-validation-required');
    }
  }
  if (value.supersededBy !== null) id(value.supersededBy, 'item.superseded-by');
  if ((value.status === 'superseded') !== (value.supersededBy !== null)) reject('item.superseded-by');
  if (value.grantsAuthority !== false) reject('item.grants-authority');
  if (value.writableBatch !== null) {
    exact(value.writableBatch, ['leaseId', 'targetWorktreeId', 'authorityReference'], 'item.writable-batch');
    id(value.writableBatch.leaseId, 'item.writable-batch');
    id(value.writableBatch.targetWorktreeId, 'item.writable-batch');
    id(value.writableBatch.authorityReference, 'item.writable-batch');
    if (!['approved', 'running', 'blocked'].includes(value.status)) reject('item.writable-batch');
  }
  if (!Array.isArray(value.transitionHistory) || value.transitionHistory.length === 0) reject('item.transition-history');
  value.transitionHistory.forEach((entry) => validateTransition(entry, 'item.transition-history'));
  if (new Set(value.transitionHistory.map(({id: transitionId}) => transitionId)).size !== value.transitionHistory.length) reject('item.transition-history-duplicate');
  const first = value.transitionHistory[0];
  if (first.fromStatus !== null || first.toStatus !== 'queued') reject('item.transition-history-initial');
  for (let index = 1; index < value.transitionHistory.length; index += 1) {
    const previous = value.transitionHistory[index - 1];
    const current = value.transitionHistory[index];
    if (current.fromStatus !== previous.toStatus || !TRANSITIONS[current.fromStatus].includes(current.toStatus)) reject('item.transition-history-order');
  }
  const last = value.transitionHistory[value.transitionHistory.length - 1];
  if (stableStringify(last) !== stableStringify(value.lastAcceptedTransition) || last.toStatus !== value.status) reject('item.last-transition');
  for (const [index, transition] of value.transitionHistory.entries()) {
    if (transition.authorityReference === value.id || transition.authorityReference === `item.${value.id}`) reject('item.self-authority');
    if (index > 0 && !value.requiredAuthority.includes(transition.authorityReference)) reject('item.transition-authority');
    if (transition.evidenceIds.some((evidenceId) => !retainedEvidenceIds.has(evidenceId))) reject('item.transition-evidence');
  }
  if (value.status === 'complete') {
    const requiredCompletionEvidenceIds = [
      ...value.resolution.evidence.map(({id: evidenceId}) => evidenceId),
      ...value.resolution.independentValidation.evidence.map(({id: evidenceId}) => evidenceId),
    ].sort(compareStrings);
    if (stableStringify(last.evidenceIds) !== stableStringify(requiredCompletionEvidenceIds)) reject('item.complete-transition-evidence');
    if (
      value.resolution.independentValidation.required
      && last.authorityReference === value.resolution.independentValidation.authorityReference
    ) reject('item.complete-self-acceptance');
  }
  if (value.writableBatch !== null) {
    if (value.writableBatch.authorityReference === value.id || value.writableBatch.authorityReference === `item.${value.id}`) reject('item.self-authority');
    if (!value.requiredAuthority.includes(value.writableBatch.authorityReference)) reject('item.writable-batch-authority');
  }
}

function unresolvedActivationItems(itemsById) {
  return [...itemsById.values()]
    .filter((item) => item.requirementClass === 'required-before-activation')
    .filter((item) => item.status !== 'complete' && item.status !== 'superseded')
    .map(({id: itemId}) => itemId)
    .sort(compareStrings);
}

function validateDependencyGraph(itemsById) {
  for (const item of itemsById.values()) {
    for (const dependencyId of item.dependencies) {
      if (dependencyId === item.id || !itemsById.has(dependencyId)) reject('item.dependency');
    }
    if (item.supersededBy !== null) {
      const replacement = itemsById.get(item.supersededBy);
      if (replacement === undefined || replacement.id === item.id || replacement.requirementClass !== item.requirementClass) reject('item.superseded-by');
    }
  }
  const visiting = new Set();
  const visited = new Set();
  const visit = (itemId) => {
    if (visiting.has(itemId)) reject('item.dependency-cycle');
    if (visited.has(itemId)) return;
    visiting.add(itemId);
    for (const dependencyId of itemsById.get(itemId).dependencies) visit(dependencyId);
    visiting.delete(itemId);
    visited.add(itemId);
  };
  for (const itemId of itemsById.keys()) visit(itemId);

  const supersessionVisiting = new Set();
  const supersessionVisited = new Set();
  const visitSupersession = (itemId) => {
    if (supersessionVisiting.has(itemId)) reject('item.supersession-cycle');
    if (supersessionVisited.has(itemId)) return;
    supersessionVisiting.add(itemId);
    const replacementId = itemsById.get(itemId).supersededBy;
    if (replacementId !== null) visitSupersession(replacementId);
    supersessionVisiting.delete(itemId);
    supersessionVisited.add(itemId);
  };
  for (const itemId of itemsById.keys()) visitSupersession(itemId);

  const dependencyResolved = (itemId) => {
    const dependency = itemsById.get(itemId);
    if (dependency.status === 'complete') return true;
    if (dependency.status === 'superseded') return dependencyResolved(dependency.supersededBy);
    return false;
  };
  for (const item of itemsById.values()) {
    if (item.status !== 'running' && item.status !== 'complete') continue;
    if (item.dependencies.some((dependencyId) => !dependencyResolved(dependencyId))) reject('item.dependency-unresolved');
  }
}

function validateRecoveryObservations(value, record) {
  exact(value, [
    'installationDigest', 'profileDigest', 'sourceSnapshot', 'parkedAdoptionSnapshot',
  ], 'record.recovery-observations');
  digest(value.installationDigest, 'record.recovery-observations');
  digest(value.profileDigest, 'record.recovery-observations');
  if (!COMMIT_PATTERN.test(value.sourceSnapshot) || !COMMIT_PATTERN.test(value.parkedAdoptionSnapshot)) reject('record.recovery-observations');
  if (
    value.installationDigest !== record.target.installation.digest
    || value.profileDigest !== record.target.profile.digest
    || value.sourceSnapshot !== record.snapshots.source.value
    || value.parkedAdoptionSnapshot !== record.snapshots.parkedAdoption.value
  ) reject('record.recovery-stale-observation');
}

export function validateAdoptionReadinessRecord(value, {recordPath} = {}) {
  rejectPrivatePaths(value);
  exact(value, [
    'format', 'version', 'adoption', 'target', 'phase', 'snapshots',
    'externalPrerequisite', 'activation', 'items', 'constraints', 'history',
    'lastAcceptedTransition', 'nextAction', 'recovery',
  ], 'record.invalid');
  if (value.format !== ADOPTION_READINESS_FORMAT || value.version !== ADOPTION_READINESS_VERSION) reject('record.format');
  exact(value.adoption, [
    'id', 'canonicalRecordPath', 'owner', 'authorityScope', 'soleCanonicalQueue',
    'grantsAuthority', 'mayWriteLifecycleRecords', 'mayActivate',
  ], 'record.adoption');
  id(value.adoption.id, 'record.adoption');
  portablePath(value.adoption.canonicalRecordPath, 'record.canonical-path');
  if (recordPath !== undefined && recordPath !== value.adoption.canonicalRecordPath) reject('record.canonical-location');
  if (value.adoption.owner !== 'adopter' || value.adoption.authorityScope !== 'cross-workflow-pre-activation-work-queue' || value.adoption.soleCanonicalQueue !== true) reject('record.adoption');
  if (value.adoption.grantsAuthority !== false || value.adoption.mayWriteLifecycleRecords !== false || value.adoption.mayActivate !== false) reject('record.authority-boundary');
  exact(value.target, ['installation', 'profile'], 'record.target');
  exact(value.target.installation, ['id', 'path', 'digest'], 'record.target-installation');
  id(value.target.installation.id, 'record.target-installation');
  portablePath(value.target.installation.path, 'record.target-installation');
  digest(value.target.installation.digest, 'record.target-installation');
  exact(value.target.profile, ['id', 'adoptionPath', 'digest'], 'record.target-profile');
  id(value.target.profile.id, 'record.target-profile');
  portablePath(value.target.profile.adoptionPath, 'record.target-profile');
  digest(value.target.profile.digest, 'record.target-profile');
  exact(value.phase, ['adoption', 'activation'], 'record.phase');
  if (value.phase.adoption !== 'parked' || value.phase.activation !== 'pre-activation') reject('record.phase');
  exact(value.snapshots, ['source', 'parkedAdoption'], 'record.snapshots');
  validateSnapshot(value.snapshots.source);
  validateSnapshot(value.snapshots.parkedAdoption);
  if (value.snapshots.source.id === value.snapshots.parkedAdoption.id) reject('snapshot.duplicate');
  const snapshotIds = new Set([value.snapshots.source.id, value.snapshots.parkedAdoption.id]);
  exact(value.externalPrerequisite, ['status', 'description', 'resolutionCriterion'], 'record.external-prerequisite');
  if (!['unmet', 'met'].includes(value.externalPrerequisite.status)) reject('record.external-prerequisite');
  text(value.externalPrerequisite.description, 'record.external-prerequisite');
  text(value.externalPrerequisite.resolutionCriterion, 'record.external-prerequisite');
  if (!Array.isArray(value.items) || value.items.length === 0) reject('record.items');
  value.items.forEach((item) => validateItem(item, snapshotIds));
  if (new Set(value.items.map(({id: itemId}) => itemId)).size !== value.items.length) reject('record.item-duplicate');
  if ([...value.items].sort((left, right) => compareStrings(left.id, right.id)).some((entry, index) => entry.id !== value.items[index].id)) reject('record.item-order');
  const itemsById = new Map(value.items.map((item) => [item.id, item]));
  validateDependencyGraph(itemsById);
  const writableOwners = new Map();
  for (const item of value.items.filter(({writableBatch}) => writableBatch !== null)) {
    if (writableOwners.has(item.writableBatch.targetWorktreeId)) reject('record.writable-batch-conflict');
    writableOwners.set(item.writableBatch.targetWorktreeId, item.id);
  }
  exact(value.activation, ['ready', 'status', 'blockingItemIds'], 'record.activation');
  const blockingItemIds = unresolvedActivationItems(itemsById);
  const ready = blockingItemIds.length === 0 && value.externalPrerequisite.status === 'met';
  if (blockingItemIds.length === 0 && value.externalPrerequisite.status !== 'met') reject('record.external-prerequisite-state');
  if (value.activation.ready !== ready || value.activation.status !== (ready ? 'YES' : 'NO')) reject('record.activation');
  stringArray(value.activation.blockingItemIds, 'record.activation', {allowEmpty: true, identifiers: true});
  if (stableStringify(value.activation.blockingItemIds) !== stableStringify(blockingItemIds)) reject('record.activation-blockers');
  if (!Array.isArray(value.constraints) || value.constraints.length === 0) reject('record.constraints');
  for (const constraint of value.constraints) {
    exact(constraint, ['id', 'title', 'statements'], 'record.constraint');
    id(constraint.id, 'record.constraint');
    text(constraint.title, 'record.constraint');
    stringArray(constraint.statements, 'record.constraint');
  }
  if (new Set(value.constraints.map(({id: constraintId}) => constraintId)).size !== value.constraints.length) reject('record.constraint-duplicate');
  if ([...value.constraints].sort((left, right) => compareStrings(left.id, right.id)).some((entry, index) => entry.id !== value.constraints[index].id)) reject('record.constraint-order');
  if (!Array.isArray(value.history) || value.history.length === 0) reject('record.history');
  for (const transition of value.history) {
    exact(transition, ['id', 'type', 'fromPhase', 'toPhase', 'authorityReference', 'evidenceIds'], 'record.history');
    id(transition.id, 'record.history');
    id(transition.type, 'record.history');
    if (transition.fromPhase !== null) text(transition.fromPhase, 'record.history');
    text(transition.toPhase, 'record.history');
    id(transition.authorityReference, 'record.history');
    stringArray(transition.evidenceIds, 'record.history', {allowEmpty: true, identifiers: true});
  }
  const last = value.history[value.history.length - 1];
  if (stableStringify(last) !== stableStringify(value.lastAcceptedTransition)) reject('record.last-transition');
  exact(value.nextAction, ['id', 'actor', 'action', 'prerequisite', 'targetItemId', 'authorityRequired'], 'record.next-action');
  id(value.nextAction.id, 'record.next-action');
  id(value.nextAction.actor, 'record.next-action');
  text(value.nextAction.action, 'record.next-action');
  text(value.nextAction.prerequisite, 'record.next-action');
  id(value.nextAction.targetItemId, 'record.next-action');
  id(value.nextAction.authorityRequired, 'record.next-action');
  if (!itemsById.has(value.nextAction.targetItemId)) reject('record.next-action-target');
  exact(value.recovery, ['canonicalSource', 'instruction', 'chatHistoryRequired', 'unknownOrContradictoryState'], 'record.recovery');
  if (value.recovery.canonicalSource !== value.adoption.canonicalRecordPath) reject('record.recovery');
  text(value.recovery.instruction, 'record.recovery');
  if (value.recovery.chatHistoryRequired !== false || value.recovery.unknownOrContradictoryState !== 'stop-closed') reject('record.recovery');
  return structuredClone(value);
}

export function evaluateAdoptionReadiness(value) {
  const record = validateAdoptionReadinessRecord(value);
  return {
    format: 'proof-carrying-workflows.adoption-readiness-evaluation',
    version: '1',
    adoptionId: record.adoption.id,
    phase: `${record.phase.adoption} / ${record.phase.activation}`,
    readyForActivation: record.activation.ready,
    status: record.activation.ready ? 'Ready for activation: YES' : `Ready for activation: NO — ${record.activation.blockingItemIds.join(', ')}`,
    blockingItemIds: record.activation.blockingItemIds,
    externalPrerequisite: record.externalPrerequisite.status,
    nextAction: record.nextAction,
  };
}

function requireHistoryPrefix(previous, current, code) {
  if (current.length < previous.length) reject(code);
  for (let index = 0; index < previous.length; index += 1) {
    if (stableStringify(current[index]) !== stableStringify(previous[index])) reject(code);
  }
}

function itemPolicy(item) {
  return {
    id: item.id,
    title: item.title,
    owner: item.owner,
    requirementClass: item.requirementClass,
    reason: item.reason,
    requiredScope: item.requiredScope,
    explicitExclusions: item.explicitExclusions,
    dependencies: item.dependencies,
    requiredAuthority: item.requiredAuthority,
    blockingPhase: item.blockingPhase,
    criteria: item.resolution.criteria,
    independentValidationRequired: item.resolution.independentValidation.required,
    independentValidationAuthorityReference: item.resolution.independentValidation.authorityReference,
    grantsAuthority: item.grantsAuthority,
  };
}

function isOwnerAuthorizedQueueIntake(previous, current, accepted) {
  if (accepted.type !== 'items-queued') return false;

  const previousItems = new Map(previous.items.map((item) => [item.id, item]));
  const currentItems = new Map(current.items.map((item) => [item.id, item]));
  const addedItems = current.items.filter((item) => !previousItems.has(item.id));
  if (addedItems.length === 0) return false;

  for (const [itemId, previousItem] of previousItems) {
    if (stableStringify(currentItems.get(itemId)) !== stableStringify(previousItem)) return false;
  }
  for (const item of addedItems) {
    const seeded = item.transitionHistory[0];
    const sourceEvidenceIds = item.sourceEvidence.map(({id: evidenceId}) => evidenceId).sort(compareStrings);
    if (
      item.status !== 'queued'
      || item.transitionHistory.length !== 1
      || seeded.authorityReference !== accepted.authorityReference
      || stableStringify(seeded.evidenceIds) !== stableStringify(sourceEvidenceIds)
    ) return false;
  }

  for (const key of [
    'adoption', 'target', 'phase', 'snapshots', 'externalPrerequisite',
    'constraints', 'nextAction', 'recovery',
  ]) {
    if (stableStringify(previous[key]) !== stableStringify(current[key])) return false;
  }

  const addedEvidenceIds = addedItems
    .flatMap((item) => item.sourceEvidence.map(({id: evidenceId}) => evidenceId))
    .sort(compareStrings);
  return stableStringify(accepted.evidenceIds) === stableStringify(addedEvidenceIds);
}

export function validateAdoptionReadinessTransition(previousValue, currentValue) {
  const previous = validateAdoptionReadinessRecord(previousValue);
  const current = validateAdoptionReadinessRecord(currentValue);
  if (stableStringify(previous.adoption) !== stableStringify(current.adoption)) reject('record.transition-identity');
  if (stableStringify(previous.constraints) !== stableStringify(current.constraints)) reject('record.transition-constraints');
  if (stableStringify(previous.recovery) !== stableStringify(current.recovery)) reject('record.transition-recovery');
  requireHistoryPrefix(previous.history, current.history, 'record.history-not-append-only');
  const currentItems = new Map(current.items.map((item) => [item.id, item]));
  for (const previousItem of previous.items) {
    const currentItem = currentItems.get(previousItem.id);
    if (currentItem === undefined) reject('record.item-history-removed');
    if (stableStringify(itemPolicy(previousItem)) !== stableStringify(itemPolicy(currentItem))) reject('record.item-policy-rewritten');
    requireHistoryPrefix(previousItem.sourceEvidence, currentItem.sourceEvidence, 'record.item-source-evidence-not-append-only');
    requireHistoryPrefix(previousItem.resolution.evidence, currentItem.resolution.evidence, 'record.item-resolution-evidence-not-append-only');
    requireHistoryPrefix(
      previousItem.resolution.independentValidation.evidence,
      currentItem.resolution.independentValidation.evidence,
      'record.item-independent-evidence-not-append-only',
    );
    requireHistoryPrefix(
      previousItem.transitionHistory,
      currentItem.transitionHistory,
      'record.item-history-not-append-only',
    );
  }
  const previousWithoutHistory = structuredClone(previous);
  const currentWithoutHistory = structuredClone(current);
  delete previousWithoutHistory.history;
  delete previousWithoutHistory.lastAcceptedTransition;
  delete currentWithoutHistory.history;
  delete currentWithoutHistory.lastAcceptedTransition;
  const semanticChange = stableStringify(previousWithoutHistory) !== stableStringify(currentWithoutHistory);
  const appendedTransitions = current.history.length - previous.history.length;
  if (!semanticChange && appendedTransitions === 0) return structuredClone(current);
  if (appendedTransitions !== 1) reject('record.transition-required');
  const accepted = current.history[current.history.length - 1];
  const previousPhase = `${previous.phase.adoption} / ${previous.phase.activation}`;
  const currentPhase = `${current.phase.adoption} / ${current.phase.activation}`;
  if (
    accepted.fromPhase !== previousPhase
    || accepted.toPhase !== currentPhase
  ) reject('record.transition-authority');
  if (
    accepted.authorityReference !== previous.nextAction.authorityRequired
    && !isOwnerAuthorizedQueueIntake(previous, current, accepted)
  ) reject('record.transition-authority');
  return structuredClone(current);
}

export function recoverAdoptionReadiness(value, {observations} = {}) {
  const record = validateAdoptionReadinessRecord(value);
  if (observations === undefined) reject('record.recovery-observations-required');
  validateRecoveryObservations(observations, record);
  return {
    phase: structuredClone(record.phase),
    activation: evaluateAdoptionReadiness(record),
    nextAction: structuredClone(record.nextAction),
    recoveryInstruction: record.recovery.instruction,
  };
}

export function serializeAdoptionReadiness(value) {
  return stableStringify(validateAdoptionReadinessRecord(value));
}
