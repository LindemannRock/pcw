/** @copyright Copyright (c) 2026 LindemannRock */
import {
  buildDomainAuthorityPayload,
  computeAdoptionConfigDigest,
  computeCraftPluginProfileDigest,
  computeDomainAuthorityDigest,
  getCraftPluginProfile,
  validateAdoptionConfig,
  validateAdoptionReport,
  validateCraftPluginProfile,
  validateDomainAuthorityPayload,
  validateReportAgainstAdoptionConfig,
} from '@proof-carrying-workflows/craft-plugin-profile';
import {
  computeClaimDigest,
  validateClaim,
  validateDependency,
  validateExpectationSet,
} from '@proof-carrying-workflows/suite-store/contracts';
import {
  ASSERTION_FORMAT,
  CLAIM_ID,
  CRAFT_SUITE_POLICY,
  DIGEST_PATTERN,
  DOMAIN_RESULT_REFERENCE_FORMAT,
  ID_PATTERN,
  POLICY_FORMAT,
  PROPOSAL_FORMAT,
  VERSION,
  WORKFLOW_IDS,
} from './constants.mjs';
import {compareStrings, conditionalRecordId, digestPortable, stablePortableStringify, targetIdFor} from './digests.mjs';
import {CraftSuiteStoreError} from './errors.mjs';

function exact(value, keys, code) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new CraftSuiteStoreError(code);
  const actual = Object.keys(value).sort(compareStrings);
  const expected = [...keys].sort(compareStrings);
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new CraftSuiteStoreError(code);
  }
}

function digest(value, code) {
  if (typeof value !== 'string' || !DIGEST_PATTERN.test(value)) throw new CraftSuiteStoreError(code);
}

function id(value, code) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) throw new CraftSuiteStoreError(code);
}

function sortedUnique(values, key, code) {
  const keys = values.map(key);
  const sorted = [...keys].sort(compareStrings);
  if (keys.some((value, index) => value !== sorted[index]) || new Set(keys).size !== keys.length) {
    throw new CraftSuiteStoreError(code);
  }
}

function clone(value) {
  return structuredClone(value);
}

function normalizedCraftInputs({profile, adoptionConfig, report}) {
  const normalizedProfile = validateCraftPluginProfile(profile);
  const config = validateAdoptionConfig(adoptionConfig);
  const normalizedReport = validateReportAgainstAdoptionConfig(report, config);
  return {profile: normalizedProfile, config, report: normalizedReport};
}

export function getCraftSuitePolicy() {
  return clone(CRAFT_SUITE_POLICY);
}

export function validateCraftSuitePolicy(value) {
  exact(value, ['format', 'version', 'currentClaimAuthority', 'workflows'], 'policy.invalid');
  if (value.format !== POLICY_FORMAT || value.version !== VERSION || !Array.isArray(value.workflows) || value.workflows.length !== CRAFT_SUITE_POLICY.workflows.length) {
    throw new CraftSuiteStoreError('policy.invalid');
  }
  exact(value.currentClaimAuthority, ['minimumCompletionIntent', 'acceptedCompletionIntents'], 'policy.invalid');
  if (
    value.currentClaimAuthority.minimumCompletionIntent !== CRAFT_SUITE_POLICY.currentClaimAuthority.minimumCompletionIntent ||
    !Array.isArray(value.currentClaimAuthority.acceptedCompletionIntents) ||
    value.currentClaimAuthority.acceptedCompletionIntents.length !== CRAFT_SUITE_POLICY.currentClaimAuthority.acceptedCompletionIntents.length ||
    value.currentClaimAuthority.acceptedCompletionIntents.some((entry, index) => entry !== CRAFT_SUITE_POLICY.currentClaimAuthority.acceptedCompletionIntents[index])
  ) throw new CraftSuiteStoreError('policy.invalid');
  for (const [index, workflow] of value.workflows.entries()) {
    const expected = CRAFT_SUITE_POLICY.workflows[index];
    exact(workflow, ['workflowId', 'claimId', 'selectorFamilies', 'recordRoles'], 'policy.invalid');
    if (workflow.workflowId !== expected.workflowId || workflow.claimId !== expected.claimId) throw new CraftSuiteStoreError('policy.invalid');
    for (const field of ['selectorFamilies', 'recordRoles']) {
      if (!Array.isArray(workflow[field]) || workflow[field].length !== expected[field].length || workflow[field].some((entry, entryIndex) => entry !== expected[field][entryIndex])) {
        throw new CraftSuiteStoreError('policy.invalid');
      }
    }
  }
  return clone(CRAFT_SUITE_POLICY);
}

export function computeCraftSuitePolicyDigest(value = CRAFT_SUITE_POLICY) {
  return digestPortable(validateCraftSuitePolicy(value));
}

export function deriveCraftPluginTargetIdentity({profile, adoptionConfig, report}) {
  const normalized = normalizedCraftInputs({profile, adoptionConfig, report});
  return Object.freeze({
    targetId: targetIdFor(normalized.report.target.composerPackage, normalized.report.target.craftHandle),
    composerPackage: normalized.report.target.composerPackage,
    craftHandle: normalized.report.target.craftHandle,
  });
}

export function deriveCraftPluginTargetId({composerPackage, craftHandle}) {
  if (typeof composerPackage !== 'string' || !/^[a-z0-9][a-z0-9_.-]*\/[a-z0-9][a-z0-9_.-]*$/u.test(composerPackage) || typeof craftHandle !== 'string' || !ID_PATTERN.test(craftHandle)) {
    throw new CraftSuiteStoreError('target.identity-invalid');
  }
  return targetIdFor(composerPackage, craftHandle);
}

function toSuiteSelectors(config, selectorFamilies) {
  const values = selectorFamilies.flatMap((family) => config.selectors[family].map(({type, pattern}) => ({
    kind: type === 'literal' ? 'path' : 'glob',
    value: pattern,
  })));
  const unique = new Map(values.map((value) => [`${value.kind}\u0000${value.value}`, value]));
  return [...unique.values()].sort((left, right) => compareStrings(`${left.kind}\u0000${left.value}`, `${right.kind}\u0000${right.value}`));
}

function canonicalRecordByKind(report, kind) {
  return report.records.canonical.find((record) => record.kind === kind);
}

function recordInput(record, recordId) {
  return record.exists ? {id: recordId, digest: record.digest} : null;
}

function applicableRecords(workflow, config, report) {
  const records = [];
  for (const role of workflow.recordRoles) {
    if (role === 'applicable-audit') {
      const applicable = report.records.canonical.find(({path}) => path === report.release.applicableAuditRecord);
      records.push({recordId: `craft-record:${applicable.kind}`, record: applicable});
    } else if (role === 'legacy-audit-when-required') {
      if (report.release.legacyMigrationRequired) {
        records.push({recordId: 'craft-record:audit-legacy', record: canonicalRecordByKind(report, 'audit-legacy')});
      }
    } else if (role === 'conditional-workflow-records') {
      const mappingIds = new Set(config.records.conditional.filter((mapping) => mapping.workflowId === workflow.workflowId).map(({id: mappingId}) => mappingId));
      for (const record of report.records.conditional.filter(({mappingId}) => mappingIds.has(mappingId))) {
        records.push({recordId: conditionalRecordId(record.mappingId, record.path), record: {...record, exists: true}});
      }
    } else {
      records.push({recordId: `craft-record:${role}`, record: canonicalRecordByKind(report, role)});
    }
  }
  records.sort((left, right) => compareStrings(left.recordId, right.recordId));
  return records;
}

function sharedCandidates(sharedTargets) {
  if (!Array.isArray(sharedTargets)) throw new CraftSuiteStoreError('proposal.shared-targets');
  return sharedTargets.map((candidate) => {
    exact(candidate, ['adoptionConfig', 'report'], 'proposal.shared-target');
    const normalized = normalizedCraftInputs({
      profile: getCraftPluginProfile(),
      adoptionConfig: candidate.adoptionConfig,
      report: candidate.report,
    });
    return {
      ...normalized,
      targetId: targetIdFor(normalized.report.target.composerPackage, normalized.report.target.craftHandle),
    };
  });
}

function mergeDependencies(values) {
  const merged = new Map();
  for (const value of values) {
    const key = `${value.targetId}\u0000${value.sourceSnapshot}`;
    const prior = merged.get(key);
    const selectors = [...(prior?.selectors ?? []), ...value.selectors];
    const unique = new Map(selectors.map((selector) => [`${selector.kind}\u0000${selector.value}`, selector]));
    merged.set(key, {
      targetId: value.targetId,
      sourceSnapshot: value.sourceSnapshot,
      selectors: [...unique.values()].sort((left, right) => compareStrings(`${left.kind}\u0000${left.value}`, `${right.kind}\u0000${right.value}`)),
    });
  }
  return [...merged.values()].sort((left, right) => compareStrings(`${left.targetId}\u0000${left.sourceSnapshot}`, `${right.targetId}\u0000${right.sourceSnapshot}`));
}

export function buildCraftSuiteProposal({profile, adoptionConfig, report, sharedTargets = []}) {
  const normalized = normalizedCraftInputs({profile, adoptionConfig, report});
  const identity = deriveCraftPluginTargetIdentity({profile: normalized.profile, adoptionConfig: normalized.config, report: normalized.report});
  const candidates = sharedCandidates(sharedTargets);
  const candidatesByPackage = new Map();
  for (const candidate of candidates) {
    const entries = candidatesByPackage.get(candidate.report.target.composerPackage) ?? [];
    entries.push(candidate);
    candidatesByPackage.set(candidate.report.target.composerPackage, entries);
  }
  const unresolved = [];
  const resolved = [];
  for (const dependency of normalized.report.sharedDependencies) {
    const matches = candidatesByPackage.get(dependency.composerPackage) ?? [];
    let reason = null;
    if (!dependency.declared) reason = 'not-declared';
    else if (matches.length === 0) reason = 'target-not-supplied';
    else if (matches.length > 1) reason = 'target-ambiguous';
    if (reason !== null) {
      unresolved.push({id: dependency.id, composerPackage: dependency.composerPackage, reason});
      continue;
    }
    const target = matches[0];
    if (target.targetId === identity.targetId) throw new CraftSuiteStoreError('proposal.shared-self');
    resolved.push({dependency, target});
  }
  unresolved.sort((left, right) => compareStrings(left.id, right.id));
  const policy = validateCraftSuitePolicy(CRAFT_SUITE_POLICY);
  const workflows = policy.workflows.map((workflow) => {
    const applicable = applicableRecords(workflow, normalized.config, normalized.report);
    const recordInputs = applicable.map(({recordId, record}) => recordInput(record, recordId)).filter((value) => value !== null);
    const missingRecordInputIds = applicable.filter(({record}) => !record.exists).map(({recordId}) => recordId);
    const dependencies = [{
      targetId: identity.targetId,
      sourceSnapshot: normalized.report.repository.initialSnapshot,
      selectors: toSuiteSelectors(normalized.config, workflow.selectorFamilies),
    }];
    for (const {target} of resolved) {
      dependencies.push({
        targetId: target.targetId,
        sourceSnapshot: target.report.repository.initialSnapshot,
        selectors: toSuiteSelectors(target.config, workflow.selectorFamilies),
      });
    }
    return {
      workflowId: workflow.workflowId,
      claimId: workflow.claimId,
      recordInputs,
      missingRecordInputIds,
      dependencies: mergeDependencies(dependencies),
    };
  });
  return validateCraftSuiteProposal({
    format: PROPOSAL_FORMAT,
    version: VERSION,
    adapterPolicyDigest: computeCraftSuitePolicyDigest(policy),
    profileDigest: computeCraftPluginProfileDigest(normalized.profile),
    adoptionConfigDigest: computeAdoptionConfigDigest(normalized.config),
    adoptionReportDigest: digestPortable(validateAdoptionReport(normalized.report)),
    subject: {targetId: identity.targetId, snapshot: normalized.report.repository.initialSnapshot},
    target: {composerPackage: identity.composerPackage, craftHandle: identity.craftHandle},
    workflows,
    unresolvedSharedPackages: unresolved,
  });
}

export function validateCraftSuiteProposal(value) {
  const code = 'proposal.invalid';
  exact(value, ['format', 'version', 'adapterPolicyDigest', 'profileDigest', 'adoptionConfigDigest', 'adoptionReportDigest', 'subject', 'target', 'workflows', 'unresolvedSharedPackages'], code);
  if (value.format !== PROPOSAL_FORMAT || value.version !== VERSION) throw new CraftSuiteStoreError(code);
  for (const field of ['adapterPolicyDigest', 'profileDigest', 'adoptionConfigDigest', 'adoptionReportDigest']) digest(value[field], code);
  if (value.adapterPolicyDigest !== computeCraftSuitePolicyDigest()) throw new CraftSuiteStoreError('proposal.policy-mismatch');
  exact(value.subject, ['targetId', 'snapshot'], code);
  id(value.subject.targetId, code);
  if (typeof value.subject.snapshot !== 'string' || value.subject.snapshot.length === 0) throw new CraftSuiteStoreError(code);
  exact(value.target, ['composerPackage', 'craftHandle'], code);
  if (!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/u.test(value.target.composerPackage)) throw new CraftSuiteStoreError(code);
  id(value.target.craftHandle, code);
  if (targetIdFor(value.target.composerPackage, value.target.craftHandle) !== value.subject.targetId) throw new CraftSuiteStoreError('proposal.target-mismatch');
  if (!Array.isArray(value.workflows) || value.workflows.length !== WORKFLOW_IDS.length) throw new CraftSuiteStoreError(code);
  for (const [index, workflow] of value.workflows.entries()) {
    exact(workflow, ['workflowId', 'claimId', 'recordInputs', 'missingRecordInputIds', 'dependencies'], code);
    if (workflow.workflowId !== WORKFLOW_IDS[index] || workflow.claimId !== CLAIM_ID) throw new CraftSuiteStoreError(code);
    if (!Array.isArray(workflow.recordInputs) || !Array.isArray(workflow.missingRecordInputIds) || !Array.isArray(workflow.dependencies)) throw new CraftSuiteStoreError(code);
    for (const input of workflow.recordInputs) {
      exact(input, ['id', 'digest'], code);
      id(input.id, code);
      digest(input.digest, code);
    }
    sortedUnique(workflow.recordInputs, ({id: inputId}) => inputId, code);
    workflow.missingRecordInputIds.forEach((inputId) => id(inputId, code));
    sortedUnique(workflow.missingRecordInputIds, (inputId) => inputId, code);
    if (workflow.recordInputs.some(({id: inputId}) => workflow.missingRecordInputIds.includes(inputId))) throw new CraftSuiteStoreError(code);
    for (const dependency of workflow.dependencies) validateDependency(dependency, code);
    sortedUnique(workflow.dependencies, (dependency) => `${dependency.targetId}\u0000${dependency.sourceSnapshot}`, code);
    if (!workflow.dependencies.some((dependency) => dependency.targetId === value.subject.targetId && dependency.sourceSnapshot === value.subject.snapshot)) {
      throw new CraftSuiteStoreError(code);
    }
  }
  if (!Array.isArray(value.unresolvedSharedPackages)) throw new CraftSuiteStoreError(code);
  for (const dependency of value.unresolvedSharedPackages) {
    exact(dependency, ['id', 'composerPackage', 'reason'], code);
    id(dependency.id, code);
    if (!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/u.test(dependency.composerPackage) || !['not-declared', 'target-not-supplied', 'target-ambiguous'].includes(dependency.reason)) throw new CraftSuiteStoreError(code);
  }
  sortedUnique(value.unresolvedSharedPackages, ({id: dependencyId}) => dependencyId, code);
  return clone(value);
}

export function computeCraftSuiteProposalDigest(value) {
  return digestPortable(validateCraftSuiteProposal(value));
}

export function buildCraftWorkflowExpectationSet({profile, adoptionConfig, report, checkpointDigest}) {
  digest(checkpointDigest, 'expectation.checkpoint');
  const identity = deriveCraftPluginTargetIdentity({profile, adoptionConfig, report});
  const expectations = WORKFLOW_IDS.map((workflowId) => ({targetId: identity.targetId, workflowId, claimId: CLAIM_ID}));
  return validateExpectationSet({
    format: 'proof-carrying-workflows.suite-expectation-set',
    version: '2',
    expectationSetId: `craft-workflows:${digestPortable(identity).slice('sha256:'.length)}`,
    checkpointDigest,
    expectations,
  });
}

export function validateCraftCurrentAssertion(value) {
  const code = 'assertion.invalid';
  exact(value, ['format', 'version', 'proposalDigest', 'subject', 'workflowId', 'claimId', 'state', 'authorityDigest', 'result', 'supportingRun', 'previousClaimDigest'], code);
  if (value.format !== ASSERTION_FORMAT || value.version !== VERSION || value.state !== 'current') throw new CraftSuiteStoreError(code);
  digest(value.proposalDigest, code);
  exact(value.subject, ['targetId', 'snapshot'], code);
  id(value.subject.targetId, code);
  if (typeof value.subject.snapshot !== 'string' || value.subject.snapshot.length === 0) throw new CraftSuiteStoreError(code);
  if (!WORKFLOW_IDS.includes(value.workflowId) || value.claimId !== CLAIM_ID) throw new CraftSuiteStoreError(code);
  digest(value.authorityDigest, code);
  exact(value.result, ['id', 'digest'], code);
  id(value.result.id, code);
  if (value.result.id === 'craft-suite-proposal') throw new CraftSuiteStoreError(code);
  digest(value.result.digest, code);
  if (value.supportingRun !== null) {
    exact(value.supportingRun, ['targetId', 'runId', 'headDigest'], code);
    id(value.supportingRun.targetId, code);
    id(value.supportingRun.runId, code);
    digest(value.supportingRun.headDigest, code);
  }
  if (value.previousClaimDigest !== null) digest(value.previousClaimDigest, code);
  return clone(value);
}

function validateCraftClaimContext(value) {
  exact(value, ['profile', 'adoptionConfig', 'report', 'sharedTargets'], 'claim.context-invalid');
  if (!Array.isArray(value.sharedTargets)) throw new CraftSuiteStoreError('claim.context-invalid');
  return value;
}

function validateRetainedAuthority(value, context, workflowId) {
  exact(value, ['payload', 'expectedDigest'], 'claim.authority-invalid');
  digest(value.expectedDigest, 'claim.authority-invalid');
  const payload = validateDomainAuthorityPayload(value.payload);
  const actualDigest = computeDomainAuthorityDigest(payload);
  if (actualDigest !== value.expectedDigest) throw new CraftSuiteStoreError('claim.authority-anchor-mismatch');
  if (payload.selection.workflowId !== workflowId) throw new CraftSuiteStoreError('claim.authority-workflow-mismatch');
  if (!CRAFT_SUITE_POLICY.currentClaimAuthority.acceptedCompletionIntents.includes(payload.selection.completionIntent)) {
    throw new CraftSuiteStoreError('claim.authority-intent-insufficient');
  }
  const rebuilt = buildDomainAuthorityPayload({
    profile: context.profile,
    adoptionConfig: context.adoptionConfig,
    report: context.report,
    workflowId: payload.selection.workflowId,
    phase: payload.selection.phase,
    mode: payload.selection.mode,
    completionIntent: payload.selection.completionIntent,
    meaningfulTests: payload.selection.meaningfulTests,
    requiredCheckRecipeIds: payload.requiredCheckRecipeIds,
    externalCoordinationDecisions: payload.externalCoordination.map(({id: entryId, status, evidenceDigest}) => ({id: entryId, status, evidenceDigest})),
  });
  if (stablePortableStringify(rebuilt) !== stablePortableStringify(payload)) throw new CraftSuiteStoreError('claim.authority-context-mismatch');
  return {payload, digest: actualDigest};
}

function validateRetainedDomainResult(value) {
  exact(value, ['record', 'expectedDigest'], 'claim.result-invalid');
  digest(value.expectedDigest, 'claim.result-invalid');
  exact(value.record, ['id', 'digest'], 'claim.result-invalid');
  id(value.record.id, 'claim.result-invalid');
  if (value.record.id === 'craft-suite-proposal') throw new CraftSuiteStoreError('claim.result-invalid');
  digest(value.record.digest, 'claim.result-invalid');
  if (computeCraftDomainResultReferenceDigest(value.record) !== value.expectedDigest) throw new CraftSuiteStoreError('claim.result-anchor-mismatch');
  return clone(value.record);
}

export function computeCraftDomainResultReferenceDigest(value) {
  exact(value, ['id', 'digest'], 'claim.result-invalid');
  id(value.id, 'claim.result-invalid');
  if (value.id === 'craft-suite-proposal') throw new CraftSuiteStoreError('claim.result-invalid');
  digest(value.digest, 'claim.result-invalid');
  return digestPortable({
    format: DOMAIN_RESULT_REFERENCE_FORMAT,
    version: VERSION,
    id: value.id,
    digest: value.digest,
  });
}

export function buildCraftDomainClaim({context, proposal, assertion, retainedAuthority, retainedDomainResult}) {
  const normalizedContext = validateCraftClaimContext(context);
  const normalizedProposal = validateCraftSuiteProposal(proposal);
  const normalizedAssertion = validateCraftCurrentAssertion(assertion);
  const expectedProposal = buildCraftSuiteProposal(normalizedContext);
  const expectedProposalDigest = computeCraftSuiteProposalDigest(expectedProposal);
  if (stablePortableStringify(normalizedProposal) !== stablePortableStringify(expectedProposal)) throw new CraftSuiteStoreError('claim.proposal-context-mismatch');
  if (normalizedAssertion.proposalDigest !== expectedProposalDigest) throw new CraftSuiteStoreError('assertion.proposal-mismatch');
  if (JSON.stringify(normalizedAssertion.subject) !== JSON.stringify(normalizedProposal.subject)) throw new CraftSuiteStoreError('assertion.subject-mismatch');
  const workflow = normalizedProposal.workflows.find(({workflowId}) => workflowId === normalizedAssertion.workflowId);
  if (workflow === undefined || workflow.claimId !== normalizedAssertion.claimId) throw new CraftSuiteStoreError('assertion.workflow-mismatch');
  if (workflow.missingRecordInputIds.length > 0) throw new CraftSuiteStoreError('assertion.record-input-missing');
  if (normalizedProposal.unresolvedSharedPackages.length > 0) throw new CraftSuiteStoreError('assertion.shared-target-unresolved');
  const authority = validateRetainedAuthority(retainedAuthority, normalizedContext, normalizedAssertion.workflowId);
  if (normalizedAssertion.authorityDigest !== authority.digest) throw new CraftSuiteStoreError('claim.assertion-authority-mismatch');
  const domainResult = validateRetainedDomainResult(retainedDomainResult);
  if (normalizedAssertion.result.id !== domainResult.id || normalizedAssertion.result.digest !== domainResult.digest) {
    throw new CraftSuiteStoreError('claim.assertion-result-mismatch');
  }
  if (normalizedAssertion.supportingRun !== null && normalizedAssertion.supportingRun.targetId !== normalizedProposal.subject.targetId) {
    throw new CraftSuiteStoreError('assertion.run-target-mismatch');
  }
  return validateClaim({
    format: 'proof-carrying-workflows.suite-claim',
    version: '2',
    claimId: normalizedAssertion.claimId,
    workflowId: normalizedAssertion.workflowId,
    subject: normalizedProposal.subject,
    state: 'current',
    basis: {
      authorityDigest: normalizedAssertion.authorityDigest,
      recordInputs: workflow.recordInputs,
      evidence: [
        {id: 'craft-suite-proposal', digest: expectedProposalDigest},
        domainResult,
      ].sort((left, right) => compareStrings(left.id, right.id)),
      supportingRun: normalizedAssertion.supportingRun,
    },
    dependencies: workflow.dependencies,
    previousClaimDigest: normalizedAssertion.previousClaimDigest,
  });
}

export function computeCraftDomainClaimDigest(input) {
  return computeClaimDigest(buildCraftDomainClaim(input));
}
