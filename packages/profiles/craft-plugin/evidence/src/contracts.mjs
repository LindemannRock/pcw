/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {canonicalize, compareStrings, stableStringify, validateEvaluationInput} from '@proof-carrying-workflows/kernel';
import {
  buildDomainAuthorityPayload,
  computeAdoptionConfigDigest,
  computeCraftPluginProfileDigest,
  validateAdoptionConfig,
  validateCraftPluginProfile,
  validateDomainAuthorityPayload,
  validateReportAgainstAdoptionConfig,
  verifyRecipeCommitmentsAgainstReport,
} from '@proof-carrying-workflows/craft-plugin-profile';
import {computeLinkedAuthorityDigest} from '@proof-carrying-workflows/linked-proof';
import {computeTrustPolicyDigest} from '@proof-carrying-workflows/authenticated-provenance';
import {digestEvidencePlan, validateEvidencePlan} from '@proof-carrying-workflows/evidence/contracts';
import {validateAuthority} from '@proof-carrying-workflows/orchestrator/contracts';
import {
  AUTHORITY_FORMAT,
  BINDING_FORMAT,
  DIGEST_PATTERN,
  EXECUTION_CONTRACT,
  ID_PATTERN,
  PROPOSAL_FORMAT,
  SNAPSHOT_PATTERN,
  VERSION,
} from './constants.mjs';
import {asCraftEvidenceError, CraftEvidenceError} from './errors.mjs';
import {canonicalEqual, exact, requireValue} from './structure.mjs';

const SENSITIVE_ENVIRONMENT_NAME = /(?:^|_)(?:API_KEY|APIKEY|TOKEN|PASSWORD|PASSWD|SECRET|CREDENTIAL|CREDENTIALS|PRIVATE_KEY|PRIVATEKEY|ACCESS_KEY|ACCESSKEY|AUTHORIZATION|COOKIE)(?:_|$)/u;

function requireSafePlanEnvironment(plan) {
  requireValue(
    plan.checks.every((check) => Object.keys(check.environment).every((key) => !SENSITIVE_ENVIRONMENT_NAME.test(key.toUpperCase()))),
    'craft-evidence.execution-invalid',
  );
  return plan;
}

function digest(value) {
  return `sha256:${createHash('sha256').update(stableStringify(value), 'utf8').digest('hex')}`;
}

function canonicalSelectors(selectors) {
  return selectors.map((selector) => canonicalize(selector)).sort((left, right) =>
    compareStrings(left.kind, right.kind) || compareStrings(left.value, right.value));
}

function canonicalAuthorization(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return canonicalize({
    ...value,
    allowedActions: Array.isArray(value.allowedActions) ? [...value.allowedActions].sort(compareStrings) : value.allowedActions,
    allowedPathSelectors: Array.isArray(value.allowedPathSelectors) ? canonicalSelectors(value.allowedPathSelectors) : value.allowedPathSelectors,
    deniedPathSelectors: Array.isArray(value.deniedPathSelectors) ? canonicalSelectors(value.deniedPathSelectors) : value.deniedPathSelectors,
    requiredEvidence: Array.isArray(value.requiredEvidence) ? [...value.requiredEvidence].sort(compareStrings) : value.requiredEvidence,
  });
}

function canonicalClaims(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.claims)) return value;
  return canonicalize({
    ...value,
    claims: value.claims.map((claim) => canonicalize({
      ...claim,
      pathDependencySelectors: Array.isArray(claim.pathDependencySelectors)
        ? canonicalSelectors(claim.pathDependencySelectors)
        : claim.pathDependencySelectors,
    })).sort((left, right) => compareStrings(left.id, right.id)),
  });
}

function validateKernelRecords(authorization, claims, baselineSnapshot, recipeIds) {
  const normalizedAuthorization = canonicalAuthorization(authorization);
  const normalizedClaims = canonicalClaims(claims);
  requireValue(canonicalEqual(authorization, normalizedAuthorization), 'craft-evidence.cross-binding-mismatch');
  requireValue(canonicalEqual(claims, normalizedClaims), 'craft-evidence.cross-binding-mismatch');
  try {
    validateEvaluationInput({
      repositoryState: {version: VERSION, baselineSnapshot, resultSnapshot: baselineSnapshot},
      authorization: normalizedAuthorization,
      changeSet: {version: VERSION, baselineSnapshot, resultSnapshot: baselineSnapshot, changes: [], evidence: []},
      claims: normalizedClaims,
    });
  } catch {
    throw new CraftEvidenceError('craft-evidence.input-invalid');
  }
  requireValue(
    normalizedAuthorization.baselineSnapshot === baselineSnapshot &&
      canonicalEqual(normalizedAuthorization.requiredEvidence, recipeIds),
    'craft-evidence.cross-binding-mismatch',
  );
  return {authorization: normalizedAuthorization, claims: normalizedClaims};
}

function rebuildDomainAuthority({profile, adoptionConfig, report, domainAuthority}) {
  const normalized = validateDomainAuthorityPayload(domainAuthority);
  const rebuilt = buildDomainAuthorityPayload({
    profile,
    adoptionConfig,
    report,
    workflowId: normalized.selection.workflowId,
    phase: normalized.selection.phase,
    mode: normalized.selection.mode,
    completionIntent: normalized.selection.completionIntent,
    meaningfulTests: normalized.selection.meaningfulTests,
    requiredCheckRecipeIds: normalized.requiredCheckRecipeIds,
    externalCoordinationDecisions: normalized.externalCoordination.map(({id, status, evidenceDigest}) => ({id, status, evidenceDigest})),
  });
  requireValue(canonicalEqual(normalized, rebuilt), 'craft-evidence.cross-binding-mismatch');
  return normalized;
}

function absolutePosix(value) {
  return typeof value === 'string' && value.startsWith('/') && !value.includes('\\') &&
    !/[\u0000-\u001f\u007f]/u.test(value) &&
    value.split('/').slice(1).every((part) => part !== '' && part !== '.' && part !== '..');
}

export function validateCraftEvidenceResolution(value, adoptionConfig, domainAuthority) {
  exact(value, ['format', 'version', 'executionContract', 'targetPath', 'baselineSnapshot', 'recipeIds', 'checks', 'runnerLimitations'], 'craft-evidence.execution-invalid');
  requireValue(value.format === 'proof-carrying-workflows.craft-plugin-evidence-resolution' && value.version === VERSION && value.executionContract === EXECUTION_CONTRACT, 'craft-evidence.execution-invalid');
  const config = validateAdoptionConfig(adoptionConfig);
  const authority = validateDomainAuthorityPayload(domainAuthority);
  requireValue(absolutePosix(value.targetPath) && value.baselineSnapshot === authority.repository.initialSnapshot && canonicalEqual(value.recipeIds, authority.requiredCheckRecipeIds), 'craft-evidence.cross-binding-mismatch');
  requireValue(Array.isArray(value.checks) && value.checks.length === value.recipeIds.length && Array.isArray(value.runnerLimitations) && value.runnerLimitations.length === value.recipeIds.length, 'craft-evidence.execution-invalid');
  const recipes = new Map(config.checkRecipes.map((recipe) => [recipe.id, recipe]));
  for (const [index, recipeId] of value.recipeIds.entries()) {
    const recipe = recipes.get(recipeId);
    const check = value.checks[index];
    const limitation = value.runnerLimitations[index];
    requireValue(recipe !== undefined && recipe.evidenceEligible && recipe.classification !== 'mutating-action', 'craft-evidence.execution-invalid');
    exact(limitation, ['id', 'boundary'], 'craft-evidence.execution-invalid');
    requireValue(limitation.id === recipeId, 'craft-evidence.execution-invalid');
    const commonKeys = ['id', 'runner', 'executable', 'arguments', 'workingDirectory', 'environment', 'timeoutMilliseconds', 'maxOutputBytes'];
    if (recipe.runner === 'ddev') commonKeys.push('containerPaths');
    exact(check, commonKeys, 'craft-evidence.execution-invalid');
    requireValue(check.id === recipeId && check.runner === recipe.runner, 'craft-evidence.execution-invalid');
    exact(check.executable, ['path', 'sha256'], 'craft-evidence.execution-invalid');
    requireValue(check.environment !== null && typeof check.environment === 'object' && !Array.isArray(check.environment), 'craft-evidence.execution-invalid');
    requireValue(
      Object.keys(check.environment).every((key) => !SENSITIVE_ENVIRONMENT_NAME.test(key.toUpperCase())),
      'craft-evidence.execution-invalid',
    );
    let expectedArguments;
    if (recipe.runner === 'candidate-file') {
      const expectedExecutable = join(value.targetPath, ...recipe.candidateInputs[0].pattern.split('/'));
      requireValue(check.executable.path === expectedExecutable && limitation.boundary === 'top-level-candidate-file-only', 'craft-evidence.execution-invalid');
      expectedArguments = recipe.argv.slice(1);
    } else {
      exact(check.containerPaths, ['target', 'workspace'], 'craft-evidence.execution-invalid');
      requireValue(absolutePosix(check.containerPaths.target) && absolutePosix(check.containerPaths.workspace) && limitation.boundary === 'host-launcher-and-argv-only', 'craft-evidence.execution-invalid');
      expectedArguments = recipe.argv.map((token) => token === '{target}' ? check.containerPaths.target : token === '{workspace}' ? check.containerPaths.workspace : token);
      requireValue(!expectedArguments.some((token) => /\{[^}]+\}/u.test(token)), 'craft-evidence.execution-invalid');
    }
    requireValue(canonicalEqual(check.arguments, expectedArguments), 'craft-evidence.execution-invalid');
  }
  try {
    requireSafePlanEnvironment(validateEvidencePlan({
      version: VERSION,
      id: 'resolution-validation',
      authorizationId: 'resolution-validation',
      baselineSnapshot: value.baselineSnapshot,
      checks: value.checks.map((check) => ({
        id: check.id,
        executable: check.executable,
        arguments: check.arguments,
        workingDirectory: check.workingDirectory,
        environment: check.environment,
        timeoutMilliseconds: check.timeoutMilliseconds,
        maxOutputBytes: check.maxOutputBytes,
      })),
    }));
  } catch {
    throw new CraftEvidenceError('craft-evidence.execution-invalid');
  }
  return canonicalize(value);
}

function normalizeCraft(craft) {
  exact(craft, ['profile', 'adoptionConfig', 'adoptionReport', 'domainAuthority'], 'craft-evidence.proposal-invalid');
  const profile = validateCraftPluginProfile(craft.profile);
  const adoptionConfig = validateAdoptionConfig(craft.adoptionConfig);
  const adoptionReport = validateReportAgainstAdoptionConfig(craft.adoptionReport, adoptionConfig);
  const domainAuthority = rebuildDomainAuthority({profile, adoptionConfig, report: adoptionReport, domainAuthority: craft.domainAuthority});
  requireValue(domainAuthority.adoptionReportDigest === digest(adoptionReport), 'craft-evidence.cross-binding-mismatch');
  verifyRecipeCommitmentsAgainstReport({authorityPayload: domainAuthority, adoptionConfig, report: adoptionReport});
  return canonicalize({profile, adoptionConfig, adoptionReport, domainAuthority});
}

function normalizeOrchestration(value, craft) {
  exact(value, ['authorityId', 'profileId', 'profileDigest', 'workflowId', 'baselineSnapshot'], 'craft-evidence.proposal-invalid');
  requireValue(
    ID_PATTERN.test(value.authorityId) &&
      value.profileId === craft.profile.id &&
      value.profileDigest === computeCraftPluginProfileDigest(craft.profile) &&
      value.workflowId === craft.domainAuthority.selection.workflowId &&
      value.baselineSnapshot === craft.domainAuthority.repository.initialSnapshot &&
      value.baselineSnapshot === craft.adoptionReport.repository.initialSnapshot &&
      SNAPSHOT_PATTERN.test(value.baselineSnapshot),
    'craft-evidence.cross-binding-mismatch',
  );
  return canonicalize(value);
}

function normalizePlanSummary(value, orchestration, recipeIds) {
  exact(value, ['version', 'id', 'authorizationId', 'baselineSnapshot', 'checkIds', 'fullPlanDigest'], 'craft-evidence.proposal-invalid');
  requireValue(
    value.version === VERSION && ID_PATTERN.test(value.id) && ID_PATTERN.test(value.authorizationId) &&
      value.authorizationId.length > 0 && value.baselineSnapshot === orchestration.baselineSnapshot &&
      DIGEST_PATTERN.test(value.fullPlanDigest) && canonicalEqual(value.checkIds, recipeIds),
    'craft-evidence.cross-binding-mismatch',
  );
  return canonicalize(value);
}

function normalizeTrustReference(value) {
  exact(value, ['id', 'generation', 'digest'], 'craft-evidence.proposal-invalid');
  requireValue(ID_PATTERN.test(value.id) && Number.isSafeInteger(value.generation) && value.generation > 0 && DIGEST_PATTERN.test(value.digest), 'craft-evidence.proposal-invalid');
  return canonicalize(value);
}

function validateCandidate(value, expectedFormat) {
  exact(value, ['format', 'version', 'executionContract', 'craft', 'orchestration', 'kernel', 'plan', 'linkedAuthorityDigest', 'runnerTrustPolicy'], 'craft-evidence.proposal-invalid');
  requireValue(value.format === expectedFormat && value.version === VERSION && value.executionContract === EXECUTION_CONTRACT, 'craft-evidence.proposal-invalid');
  const craft = normalizeCraft(value.craft);
  const orchestration = normalizeOrchestration(value.orchestration, craft);
  const recipeIds = craft.domainAuthority.requiredCheckRecipeIds;
  const plan = normalizePlanSummary(value.plan, orchestration, recipeIds);
  exact(value.kernel, ['authorization', 'claims'], 'craft-evidence.proposal-invalid');
  const kernel = validateKernelRecords(value.kernel.authorization, value.kernel.claims, orchestration.baselineSnapshot, recipeIds);
  requireValue(plan.authorizationId === kernel.authorization.id, 'craft-evidence.cross-binding-mismatch');
  const linkedAuthorityDigest = computeLinkedAuthorityDigest({
    version: VERSION,
    authorization: kernel.authorization,
    evidencePlan: {id: plan.id, fullPlanDigest: plan.fullPlanDigest},
  });
  requireValue(value.linkedAuthorityDigest === linkedAuthorityDigest, 'craft-evidence.cross-binding-mismatch');
  const runnerTrustPolicy = normalizeTrustReference(value.runnerTrustPolicy);
  return canonicalize({
    format: expectedFormat,
    version: VERSION,
    executionContract: EXECUTION_CONTRACT,
    craft,
    orchestration,
    kernel,
    plan,
    linkedAuthorityDigest,
    runnerTrustPolicy,
  });
}

export function validateCraftEvidenceProposal(value) {
  try { return validateCandidate(value, PROPOSAL_FORMAT); } catch (error) { throw asCraftEvidenceError(error, 'craft-evidence.proposal-invalid'); }
}

export function validateCraftExecutionAuthority(value) {
  try { return validateCandidate(value, AUTHORITY_FORMAT); } catch (error) { throw asCraftEvidenceError(error, 'craft-evidence.proposal-invalid'); }
}

export function computeCraftExecutionAuthorityDigest(value) {
  return digest(validateCraftExecutionAuthority(value));
}

export function materializeCraftEvidenceProposal(request) {
  try {
    exact(request, ['resolution', 'profile', 'adoptionConfig', 'adoptionReport', 'domainAuthority', 'orchestration', 'authorization', 'claims', 'planId', 'runnerTrustPolicy']);
    const {resolution, profile, adoptionConfig, adoptionReport, domainAuthority, orchestration, authorization, claims, planId, runnerTrustPolicy} = request;
    const craft = normalizeCraft({profile, adoptionConfig, adoptionReport, domainAuthority});
    const normalizedOrchestration = normalizeOrchestration(orchestration, craft);
    const recipeIds = craft.domainAuthority.requiredCheckRecipeIds;
    const normalizedResolution = validateCraftEvidenceResolution(resolution, craft.adoptionConfig, craft.domainAuthority);
    requireValue(canonicalEqual(normalizedResolution.recipeIds, recipeIds) && normalizedResolution.baselineSnapshot === normalizedOrchestration.baselineSnapshot, 'craft-evidence.cross-binding-mismatch');
    const kernel = validateKernelRecords(authorization, claims, normalizedOrchestration.baselineSnapshot, recipeIds);
    const plan = requireSafePlanEnvironment(validateEvidencePlan({
      version: VERSION,
      id: planId,
      authorizationId: kernel.authorization.id,
      baselineSnapshot: normalizedOrchestration.baselineSnapshot,
      checks: normalizedResolution.checks.map((check) => ({
        id: check.id,
        executable: check.executable,
        arguments: check.arguments,
        workingDirectory: check.workingDirectory,
        environment: check.environment,
        timeoutMilliseconds: check.timeoutMilliseconds,
        maxOutputBytes: check.maxOutputBytes,
      })),
    }));
    const fullPlanDigest = digestEvidencePlan(plan);
    const planSummary = {version: VERSION, id: plan.id, authorizationId: plan.authorizationId, baselineSnapshot: plan.baselineSnapshot, checkIds: plan.checks.map(({id}) => id), fullPlanDigest};
    const linkedAuthorityDigest = computeLinkedAuthorityDigest({version: VERSION, authorization: kernel.authorization, evidencePlan: {id: plan.id, fullPlanDigest}});
    const proposal = validateCraftEvidenceProposal({
      format: PROPOSAL_FORMAT,
      version: VERSION,
      executionContract: EXECUTION_CONTRACT,
      craft,
      orchestration: normalizedOrchestration,
      kernel,
      plan: planSummary,
      linkedAuthorityDigest,
      runnerTrustPolicy,
    });
    return {proposal, plan};
  } catch (error) {
    throw asCraftEvidenceError(error);
  }
}

export function bindCraftEvidenceAuthority(request) {
  try {
    exact(request, ['proposal', 'plan', 'expectedExecutionAuthorityDigest', 'expectedLinkedAuthorityDigest', 'trustPolicy', 'expectedTrustPolicyDigest']);
    const {proposal, plan, expectedExecutionAuthorityDigest, expectedLinkedAuthorityDigest, trustPolicy, expectedTrustPolicyDigest} = request;
    const normalizedProposal = validateCraftEvidenceProposal(proposal);
    const normalizedPlan = requireSafePlanEnvironment(validateEvidencePlan(plan));
    requireValue(
      digestEvidencePlan(normalizedPlan) === normalizedProposal.plan.fullPlanDigest &&
      normalizedPlan.id === normalizedProposal.plan.id &&
      normalizedPlan.authorizationId === normalizedProposal.plan.authorizationId &&
      normalizedPlan.baselineSnapshot === normalizedProposal.plan.baselineSnapshot &&
      canonicalEqual(normalizedPlan.checks.map(({id}) => id), normalizedProposal.plan.checkIds),
      'craft-evidence.binding-mismatch',
    );
    requireValue(DIGEST_PATTERN.test(expectedExecutionAuthorityDigest) && DIGEST_PATTERN.test(expectedLinkedAuthorityDigest) && DIGEST_PATTERN.test(expectedTrustPolicyDigest), 'craft-evidence.input-invalid');
    requireValue(normalizedProposal.linkedAuthorityDigest === expectedLinkedAuthorityDigest, 'craft-evidence.binding-mismatch');
    requireValue(normalizedProposal.runnerTrustPolicy.digest === expectedTrustPolicyDigest, 'craft-evidence.binding-mismatch');
    requireValue(computeTrustPolicyDigest(trustPolicy) === expectedTrustPolicyDigest, 'craft-evidence.binding-mismatch');
    requireValue(trustPolicy.id === normalizedProposal.runnerTrustPolicy.id && trustPolicy.generation === normalizedProposal.runnerTrustPolicy.generation, 'craft-evidence.binding-mismatch');
    const executionAuthority = validateCraftExecutionAuthority({...normalizedProposal, format: AUTHORITY_FORMAT});
    const executionAuthorityDigest = computeCraftExecutionAuthorityDigest(executionAuthority);
    requireValue(executionAuthorityDigest === expectedExecutionAuthorityDigest, 'craft-evidence.binding-mismatch');
    const runAuthority = validateAuthority({
      format: 'proof-carrying-workflows.run-authority',
      version: VERSION,
      id: executionAuthority.orchestration.authorityId,
      profileId: executionAuthority.orchestration.profileId,
      profileDigest: executionAuthority.orchestration.profileDigest,
      workflowId: executionAuthority.orchestration.workflowId,
      baselineSnapshot: executionAuthority.orchestration.baselineSnapshot,
      domainAuthorityDigest: executionAuthorityDigest,
    });
    return canonicalize({format: BINDING_FORMAT, version: VERSION, executionAuthority, executionAuthorityDigest, runAuthority});
  } catch (error) {
    throw asCraftEvidenceError(error);
  }
}

export function validateCraftExecutionBinding(value, anchors) {
  exact(value, ['format', 'version', 'executionAuthority', 'executionAuthorityDigest', 'runAuthority'], 'craft-evidence.input-invalid');
  exact(anchors, ['plan', 'expectedExecutionAuthorityDigest', 'expectedLinkedAuthorityDigest', 'trustPolicy', 'expectedTrustPolicyDigest'], 'craft-evidence.input-invalid');
  requireValue(value.format === BINDING_FORMAT && value.version === VERSION, 'craft-evidence.input-invalid');
  const rebound = bindCraftEvidenceAuthority({
    proposal: {...value.executionAuthority, format: PROPOSAL_FORMAT},
    plan: anchors.plan,
    expectedExecutionAuthorityDigest: anchors.expectedExecutionAuthorityDigest,
    expectedLinkedAuthorityDigest: anchors.expectedLinkedAuthorityDigest,
    trustPolicy: anchors.trustPolicy,
    expectedTrustPolicyDigest: anchors.expectedTrustPolicyDigest,
  });
  requireValue(canonicalEqual(value, rebound), 'craft-evidence.binding-mismatch');
  return rebound;
}

export {digest as digestCraftEvidenceRecord};
