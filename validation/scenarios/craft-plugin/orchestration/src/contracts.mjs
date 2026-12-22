/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';
import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';
import {
  buildDomainAuthorityPayload,
  computeAdoptionConfigDigest,
  computeCraftPluginProfileDigest,
  computeDomainAuthorityDigest,
  validateAdoptionConfig,
  validateAdoptionReport,
  validateCraftPluginProfile,
  validateDomainAuthorityPayload,
  validateReportAgainstAdoptionConfig,
} from '@proof-carrying-workflows/craft-plugin-profile';
import {CraftOrchestrationError} from './errors.mjs';

const VERSION = '1';
const HANDOFF_FORMAT = 'proof-carrying-workflows.craft-plugin-assessment-handoff';
const REPORT_FORMAT = 'proof-carrying-workflows.craft-plugin-assessment-validation';
const DIGEST = /^sha256:[0-9a-f]{64}$/u;
const SNAPSHOT = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/u;

function exact(value, keys, code) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new CraftOrchestrationError(code);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) throw new CraftOrchestrationError(code);
}

function validateDigest(value, code) {
  if (typeof value !== 'string' || !DIGEST.test(value)) throw new CraftOrchestrationError(code);
}

function validatePortablePath(value, code) {
  if (
    typeof value !== 'string' || value.length === 0 || value.startsWith('/') || value.startsWith('\\') ||
    /^[A-Za-z]:/u.test(value) || value.includes('\\') || /[\u0000-\u001f\u007f]/u.test(value) ||
    value.split('/').some((part) => part === '' || part === '.' || part === '..')
  ) throw new CraftOrchestrationError(code);
}

export function digestBytes(bytes) {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

export function digestRecord(value) {
  return digestBytes(Buffer.from(stableStringify(value), 'utf8'));
}

function validateBindings(value) {
  exact(value, ['profileDigest', 'adoptionConfigDigest', 'adoptionReportDigest', 'domainAuthorityDigest', 'baselineSnapshot'], 'craft-assessment.bindings');
  for (const field of ['profileDigest', 'adoptionConfigDigest', 'adoptionReportDigest', 'domainAuthorityDigest']) validateDigest(value[field], 'craft-assessment.binding-digest');
  if (typeof value.baselineSnapshot !== 'string' || !SNAPSHOT.test(value.baselineSnapshot)) throw new CraftOrchestrationError('craft-assessment.snapshot');
}

function validateNegativeClaims(value) {
  exact(value, ['sourceScanPerformed', 'checksExecuted', 'checkEvidenceProduced', 'domainAuditCompleted', 'domainApprovalGranted'], 'craft-assessment.claims');
  if (Object.values(value).some((claim) => claim !== false)) throw new CraftOrchestrationError('craft-assessment.claim-elevation');
}

function validateSelection(value) {
  exact(value, ['workflowId', 'phase', 'mode', 'completionIntent', 'meaningfulTests', 'requiredCheckRecipeIds'], 'craft-assessment.selection');
  if (value.workflowId !== 'audit' || value.mode !== 'complete' || value.completionIntent !== 'assessment-only' || value.meaningfulTests !== 'not-applicable' || !['pre-release', 'post-release'].includes(value.phase) || !Array.isArray(value.requiredCheckRecipeIds) || value.requiredCheckRecipeIds.length !== 0) throw new CraftOrchestrationError('craft-assessment.selection');
}

export function validateAssessmentHandoff(value) {
  exact(value, ['format', 'version', 'bindings', 'selection', 'observations', 'targetPreservation', 'claims'], 'craft-assessment.handoff');
  if (value.format !== HANDOFF_FORMAT || value.version !== VERSION) throw new CraftOrchestrationError('craft-assessment.handoff-version');
  validateBindings(value.bindings);
  validateSelection(value.selection);
  exact(value.observations, ['releaseClassification', 'applicableAuditRecord', 'releaseChecklistRecord', 'composerQualityScriptsDeclared'], 'craft-assessment.observations');
  if (!['pre-release', 'published'].includes(value.observations.releaseClassification)) throw new CraftOrchestrationError('craft-assessment.release');
  const record = value.observations.applicableAuditRecord;
  exact(record, ['path', 'exists', 'ignored', 'size', 'digest'], 'craft-assessment.audit-record');
  validatePortablePath(record.path, 'craft-assessment.audit-record');
  if (typeof record.exists !== 'boolean') throw new CraftOrchestrationError('craft-assessment.audit-record');
  if (record.exists) {
    if (typeof record.ignored !== 'boolean' || !Number.isSafeInteger(record.size) || record.size < 0) throw new CraftOrchestrationError('craft-assessment.audit-record');
    validateDigest(record.digest, 'craft-assessment.audit-record');
  } else if (record.ignored !== null || record.size !== null || record.digest !== null) throw new CraftOrchestrationError('craft-assessment.audit-record');
  const releaseChecklist = value.observations.releaseChecklistRecord;
  exact(releaseChecklist, ['path', 'exists', 'ignored', 'size', 'digest'], 'craft-assessment.release-record');
  validatePortablePath(releaseChecklist.path, 'craft-assessment.release-record');
  if (typeof releaseChecklist.exists !== 'boolean') throw new CraftOrchestrationError('craft-assessment.release-record');
  if (releaseChecklist.exists) {
    if (typeof releaseChecklist.ignored !== 'boolean' || !Number.isSafeInteger(releaseChecklist.size) || releaseChecklist.size < 0) throw new CraftOrchestrationError('craft-assessment.release-record');
    validateDigest(releaseChecklist.digest, 'craft-assessment.release-record');
  } else if (releaseChecklist.ignored !== null || releaseChecklist.size !== null || releaseChecklist.digest !== null) throw new CraftOrchestrationError('craft-assessment.release-record');
  exact(value.observations.composerQualityScriptsDeclared, ['ci', 'ciFull', 'qualityGate'], 'craft-assessment.scripts');
  if (Object.values(value.observations.composerQualityScriptsDeclared).some((declared) => typeof declared !== 'boolean')) throw new CraftOrchestrationError('craft-assessment.scripts');
  exact(value.targetPreservation, ['beforeDigest', 'implementerDigest', 'unchanged'], 'craft-assessment.preservation');
  validateDigest(value.targetPreservation.beforeDigest, 'craft-assessment.preservation');
  validateDigest(value.targetPreservation.implementerDigest, 'craft-assessment.preservation');
  if (value.targetPreservation.unchanged !== true || value.targetPreservation.beforeDigest !== value.targetPreservation.implementerDigest) throw new CraftOrchestrationError('craft-assessment.target-changed');
  validateNegativeClaims(value.claims);
  return canonicalize(value);
}

export function validateAssessmentValidationReport(value) {
  exact(value, ['format', 'version', 'decision', 'resultDigest', 'bindings', 'targetPreservation', 'validation', 'claims'], 'craft-assessment.validation-report');
  if (value.format !== REPORT_FORMAT || value.version !== VERSION || value.decision !== 'valid') throw new CraftOrchestrationError('craft-assessment.validation-version');
  validateDigest(value.resultDigest, 'craft-assessment.result-digest');
  validateBindings(value.bindings);
  exact(value.targetPreservation, ['beforeDigest', 'validatorDigest', 'unchanged'], 'craft-assessment.validation-preservation');
  validateDigest(value.targetPreservation.beforeDigest, 'craft-assessment.validation-preservation');
  validateDigest(value.targetPreservation.validatorDigest, 'craft-assessment.validation-preservation');
  if (value.targetPreservation.unchanged !== true || value.targetPreservation.beforeDigest !== value.targetPreservation.validatorDigest) throw new CraftOrchestrationError('craft-assessment.target-changed');
  exact(value.validation, ['authorityBindingsValid', 'adoptionReportRevalidated', 'resultContractValid', 'technicalValidationOnly'], 'craft-assessment.validation');
  if (Object.values(value.validation).some((entry) => entry !== true)) throw new CraftOrchestrationError('craft-assessment.validation');
  validateNegativeClaims(value.claims);
  return canonicalize(value);
}

function bindings({profile, adoptionConfig, report, authorityPayload}) {
  return {
    adoptionConfigDigest: computeAdoptionConfigDigest(adoptionConfig),
    adoptionReportDigest: digestRecord(validateAdoptionReport(report)),
    baselineSnapshot: report.repository.initialSnapshot,
    domainAuthorityDigest: computeDomainAuthorityDigest(authorityPayload),
    profileDigest: computeCraftPluginProfileDigest(profile),
  };
}

function negativeClaims() {
  return {checkEvidenceProduced: false, checksExecuted: false, domainApprovalGranted: false, domainAuditCompleted: false, sourceScanPerformed: false};
}

export function createAssessmentHandoff({profile, adoptionConfig, report, authorityPayload, targetStateBeforeDigest, implementerTargetStateDigest}) {
  const normalizedProfile = validateCraftPluginProfile(profile);
  const config = validateAdoptionConfig(adoptionConfig);
  const authority = validateDomainAuthorityPayload(authorityPayload);
  const normalizedReport = validateReportAgainstAdoptionConfig(report, config);
  const expectedAuthority = buildDomainAuthorityPayload({
    profile: normalizedProfile,
    adoptionConfig: config,
    report: normalizedReport,
    workflowId: authority.selection.workflowId,
    phase: authority.selection.phase,
    mode: authority.selection.mode,
    completionIntent: authority.selection.completionIntent,
    meaningfulTests: authority.selection.meaningfulTests,
    requiredCheckRecipeIds: authority.requiredCheckRecipeIds,
    externalCoordinationDecisions: authority.externalCoordination.map(({id, status, evidenceDigest}) => ({id, status, evidenceDigest})),
  });
  if (
    stableStringify(authority) !== stableStringify(expectedAuthority) ||
    authority.selection.workflowId !== 'audit' || authority.selection.mode !== 'complete' ||
    authority.selection.completionIntent !== 'assessment-only' || authority.selection.meaningfulTests !== 'not-applicable' ||
    authority.requiredCheckRecipeIds.length !== 0
  ) throw new CraftOrchestrationError('craft-assessment.authority-mismatch');
  const auditRecord = normalizedReport.records.canonical.find(({path}) => path === normalizedReport.release.applicableAuditRecord);
  const releaseChecklist = normalizedReport.records.canonical.find(({kind}) => kind === 'release-checklist');
  if (auditRecord === undefined || releaseChecklist === undefined) throw new CraftOrchestrationError('craft-assessment.audit-record');
  return validateAssessmentHandoff({
    format: HANDOFF_FORMAT,
    version: VERSION,
    bindings: bindings({profile: normalizedProfile, adoptionConfig: config, report: normalizedReport, authorityPayload: authority}),
    selection: {...authority.selection, requiredCheckRecipeIds: []},
    observations: {
      applicableAuditRecord: {path: auditRecord.path, exists: auditRecord.exists, ignored: auditRecord.ignored, size: auditRecord.size, digest: auditRecord.digest},
      composerQualityScriptsDeclared: {ci: normalizedReport.capabilities.composerScripts.ci.declared, ciFull: normalizedReport.capabilities.composerScripts.ciFull.declared, qualityGate: normalizedReport.capabilities.composerScripts.qualityGate.declared},
      releaseChecklistRecord: {path: releaseChecklist.path, exists: releaseChecklist.exists, ignored: releaseChecklist.ignored, size: releaseChecklist.size, digest: releaseChecklist.digest},
      releaseClassification: normalizedReport.release.classification,
    },
    targetPreservation: {beforeDigest: targetStateBeforeDigest, implementerDigest: implementerTargetStateDigest, unchanged: targetStateBeforeDigest === implementerTargetStateDigest},
    claims: negativeClaims(),
  });
}

export function createAssessmentValidationReport({handoff, profile, adoptionConfig, report, authorityPayload, targetStateBeforeDigest, validatorTargetStateDigest}) {
  const normalizedHandoff = validateAssessmentHandoff(handoff);
  const expectedBindings = bindings({profile, adoptionConfig, report, authorityPayload});
  const expectedHandoff = createAssessmentHandoff({
    profile,
    adoptionConfig,
    report,
    authorityPayload,
    targetStateBeforeDigest,
    implementerTargetStateDigest: validatorTargetStateDigest,
  });
  if (
    stableStringify(normalizedHandoff) !== stableStringify(expectedHandoff) ||
    stableStringify(normalizedHandoff.bindings) !== stableStringify(expectedBindings) ||
    digestRecord(report) !== authorityPayload.adoptionReportDigest
  ) throw new CraftOrchestrationError('craft-assessment.validation-mismatch');
  return validateAssessmentValidationReport({
    format: REPORT_FORMAT,
    version: VERSION,
    decision: 'valid',
    resultDigest: digestRecord(normalizedHandoff),
    bindings: expectedBindings,
    targetPreservation: {
      beforeDigest: normalizedHandoff.targetPreservation.beforeDigest,
      validatorDigest: validatorTargetStateDigest,
      unchanged: normalizedHandoff.targetPreservation.beforeDigest === validatorTargetStateDigest,
    },
    validation: {adoptionReportRevalidated: true, authorityBindingsValid: true, resultContractValid: true, technicalValidationOnly: true},
    claims: negativeClaims(),
  });
}
