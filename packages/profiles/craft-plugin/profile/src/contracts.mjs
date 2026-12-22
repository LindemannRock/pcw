/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize, compareStrings, stableStringify} from '@proof-carrying-workflows/kernel';
import {computeProfileDigest, validateProfile} from '@proof-carrying-workflows/orchestrator/contracts';
import {createHash} from 'node:crypto';
import {
  ADOPTION_FORMAT,
  CANONICAL_RECORD_KINDS,
  CRAFT_PLUGIN_PROFILE,
  DIGEST_PATTERN,
  DOMAIN_AUTHORITY_FORMAT,
  ID_PATTERN,
  REPORT_FORMAT,
  SNAPSHOT_PATTERN,
  VERSION,
  WORKFLOW_IDS,
} from './constants.mjs';
import {CraftProfileError} from './errors.mjs';

const SAFE_TEXT = /^[^\u0000-\u001f\u007f]{1,200}$/u;
const MODES = Object.freeze({
  audit: ['complete', 'targeted', 'change-triggered', 'legacy-migration'],
  documentation: ['review-only', 'authorized-update', 'create', 'change-triggered'],
  localization: ['bootstrap', 'review-repair', 'authorized-update', 'change-triggered', 'read-only-audit'],
  release: ['normal-package', 'first-public', 'store-listing-update'],
});

function exact(value, keys, code) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new CraftProfileError(code);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new CraftProfileError(code);
  }
}

function id(value, code) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) throw new CraftProfileError(code);
}

function text(value, code) {
  if (typeof value !== 'string' || value.trim() !== value || !SAFE_TEXT.test(value)) throw new CraftProfileError(code);
}

function portablePath(value, {glob = false} = {}) {
  text(value, 'adoption.path');
  if (value.startsWith('/') || value.startsWith('\\') || /^[A-Za-z]:/u.test(value) || value.includes('\\')) {
    throw new CraftProfileError('adoption.path');
  }
  const parts = value.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) throw new CraftProfileError('adoption.path');
  if (glob) {
    if (!/[*?]/u.test(value) || /[\[\]{}]/u.test(value)) throw new CraftProfileError('adoption.selector-type');
    for (const part of parts) {
      if (part.includes('**') && part !== '**') throw new CraftProfileError('adoption.selector-type');
    }
  }
  return value;
}

function selector(value) {
  exact(value, ['type', 'pattern'], 'adoption.selector');
  if (!['literal', 'glob'].includes(value.type)) throw new CraftProfileError('adoption.selector-type');
  portablePath(value.pattern, {glob: value.type === 'glob'});
}

function globRegex(pattern) {
  let source = '^';
  const segments = pattern.split('/');
  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex += 1) {
    const segment = segments[segmentIndex];
    if (segment === '**') {
      if (segmentIndex === segments.length - 1) source += `${segmentIndex > 0 ? '/' : ''}.*`;
      else source += `${segmentIndex > 0 ? '/' : ''}(?:[^/]+/)*`;
      continue;
    }
    if (segmentIndex > 0 && segments[segmentIndex - 1] !== '**') source += '/';
    for (const character of segment) {
      if (character === '*') source += '[^/]*';
      else if (character === '?') source += '[^/]';
      else source += character.replace(/[\\^$+.()|{}\[\]]/gu, '\\$&');
    }
  }
  return new RegExp(`${source}$`, 'u');
}

function selectorMatches(path, value) {
  return value.type === 'literal' ? path === value.pattern : globRegex(value.pattern).test(path);
}

function stringSet(value, allowed, code, {exactOrder = false} = {}) {
  if (!Array.isArray(value) || value.length === 0) throw new CraftProfileError(code);
  const seen = new Set();
  for (const entry of value) {
    if (typeof entry !== 'string' || !allowed.includes(entry) || seen.has(entry)) throw new CraftProfileError(code);
    seen.add(entry);
  }
  if (exactOrder && (value.length !== allowed.length || value.some((entry, index) => entry !== allowed[index]))) {
    throw new CraftProfileError(code);
  }
}

function validateRecords(records) {
  exact(records, ['canonical', 'conditional', 'externalCoordination'], 'adoption.records');
  const canonical = records.canonical;
  exact(canonical, ['audit', 'documentation', 'localization', 'release', 'planning'], 'adoption.records-canonical');
  exact(canonical.audit, ['preRelease', 'postRelease', 'legacy'], 'adoption.records-audit');
  exact(canonical.documentation, ['status', 'sourceInventory'], 'adoption.records-documentation');
  exact(canonical.localization, ['status'], 'adoption.records-localization');
  exact(canonical.release, ['checklist'], 'adoption.records-release');
  exact(canonical.planning, ['todo', 'plan'], 'adoption.records-planning');
  for (const value of [
    canonical.audit.preRelease,
    canonical.audit.postRelease,
    canonical.audit.legacy,
    canonical.documentation.status,
    canonical.documentation.sourceInventory,
    canonical.localization.status,
    canonical.release.checklist,
    canonical.planning.todo,
    canonical.planning.plan,
  ]) portablePath(value);
  if (new Set([
    canonical.audit.preRelease,
    canonical.audit.postRelease,
    canonical.audit.legacy,
    canonical.documentation.status,
    canonical.documentation.sourceInventory,
    canonical.localization.status,
    canonical.release.checklist,
    canonical.planning.todo,
    canonical.planning.plan,
  ]).size !== 9) throw new CraftProfileError('adoption.records-duplicate');
  if (!Array.isArray(records.conditional)) throw new CraftProfileError('adoption.records-conditional');
  const conditionalIds = new Set();
  for (const mapping of records.conditional) {
    exact(mapping, ['id', 'workflowId', 'selector'], 'adoption.record-conditional');
    id(mapping.id, 'adoption.record-conditional-id');
    if (conditionalIds.has(mapping.id) || !WORKFLOW_IDS.includes(mapping.workflowId)) throw new CraftProfileError('adoption.record-conditional');
    conditionalIds.add(mapping.id);
    selector(mapping.selector);
  }
  if (!Array.isArray(records.externalCoordination)) throw new CraftProfileError('adoption.records-external');
  const externalIds = new Set();
  for (const mapping of records.externalCoordination) {
    exact(mapping, ['id', 'workflowId', 'targetId', 'selector', 'boundary'], 'adoption.record-external');
    id(mapping.id, 'adoption.record-external-id');
    id(mapping.targetId, 'adoption.record-external-target');
    if (externalIds.has(mapping.id) || !WORKFLOW_IDS.includes(mapping.workflowId)) throw new CraftProfileError('adoption.record-external');
    externalIds.add(mapping.id);
    selector(mapping.selector);
    if (mapping.boundary !== 'separate-authorized-target-or-external-evidence') throw new CraftProfileError('adoption.record-external-boundary');
  }
}

function validateSelectors(selectors) {
  exact(selectors, ['productSource', 'documentation', 'localizationResources', 'publicMetadata'], 'adoption.selectors');
  for (const family of Object.values(selectors)) {
    if (!Array.isArray(family) || family.length === 0) throw new CraftProfileError('adoption.selector-family');
    family.forEach(selector);
  }
}

function validateLocalization(localization) {
  exact(localization, ['locales', 'resources'], 'adoption.localization');
  if (!Array.isArray(localization.locales) || localization.locales.length === 0) throw new CraftProfileError('adoption.locales');
  const locales = new Set();
  for (const locale of localization.locales) {
    exact(locale, ['id', 'state'], 'adoption.locale');
    if (typeof locale.id !== 'string' || !/^[a-z]{2}(?:-[A-Z]{2})?$/u.test(locale.id) || locales.has(locale.id)) {
      throw new CraftProfileError('adoption.locale-id');
    }
    if (!['required', 'optional', 'excluded'].includes(locale.state)) throw new CraftProfileError('adoption.locale-state');
    locales.add(locale.id);
  }
  if (!Array.isArray(localization.resources) || localization.resources.length === 0) throw new CraftProfileError('adoption.locale-resources');
  const mapped = new Set();
  for (const resource of localization.resources) {
    exact(resource, ['locale', 'selector'], 'adoption.locale-resource');
    if (!locales.has(resource.locale) || mapped.has(resource.locale)) throw new CraftProfileError('adoption.locale-resource');
    selector(resource.selector);
    mapped.add(resource.locale);
  }
  for (const locale of localization.locales.filter(({state}) => state !== 'excluded')) {
    if (!mapped.has(locale.id)) throw new CraftProfileError('adoption.locale-resource-missing');
  }
}

function validatePolicy(policy) {
  exact(policy, ['audit', 'documentation', 'localization', 'release'], 'adoption.policy');
  exact(policy.audit, ['phases', 'lifecycle', 'statusAuthority'], 'adoption.policy-audit');
  stringSet(policy.audit.phases, ['pre-release', 'post-release'], 'adoption.audit-phases', {exactOrder: true});
  stringSet(policy.audit.lifecycle, ['main-audit', 'separate-fix-session', 'independent-revalidation'], 'adoption.audit-lifecycle', {exactOrder: true});
  if (policy.audit.statusAuthority !== 'main-workflow-only') throw new CraftProfileError('adoption.audit-authority');
  exact(policy.documentation, ['modes', 'sourceTruth', 'writerBoundary', 'completion', 'statusAuthority'], 'adoption.policy-documentation');
  stringSet(policy.documentation.modes, MODES.documentation, 'adoption.documentation-modes', {exactOrder: true});
  if (policy.documentation.sourceTruth !== 'product-source' || policy.documentation.writerBoundary !== 'documentation-only' || policy.documentation.completion !== 'independent-semantic-revalidation') throw new CraftProfileError('adoption.documentation-handoff');
  if (policy.documentation.statusAuthority !== 'main-workflow-only') throw new CraftProfileError('adoption.documentation-authority');
  exact(policy.localization, ['modes', 'evidenceKinds', 'sourceTruth', 'writerBoundary', 'completion', 'statusAuthority'], 'adoption.policy-localization');
  stringSet(policy.localization.modes, MODES.localization, 'adoption.localization-modes', {exactOrder: true});
  stringSet(policy.localization.evidenceKinds, ['structural', 'semantic'], 'adoption.localization-evidence', {exactOrder: true});
  if (policy.localization.sourceTruth !== 'declared-source-and-call-sites' || policy.localization.writerBoundary !== 'localization-only' || policy.localization.completion !== 'structural-and-independent-semantic-revalidation') throw new CraftProfileError('adoption.localization-handoff');
  if (policy.localization.statusAuthority !== 'main-workflow-only') throw new CraftProfileError('adoption.localization-authority');
  exact(policy.release, ['modes', 'states', 'readinessBoundary', 'publicationBoundary', 'statusAuthority'], 'adoption.policy-release');
  stringSet(policy.release.modes, MODES.release, 'adoption.release-modes', {exactOrder: true});
  stringSet(policy.release.states, ['readiness', 'publication-authorization', 'publication', 'post-publication-verification'], 'adoption.release-states', {exactOrder: true});
  if (policy.release.readinessBoundary !== 'candidate-specific' || policy.release.publicationBoundary !== 'separate-authority') throw new CraftProfileError('adoption.release-handoff');
  if (policy.release.statusAuthority !== 'main-workflow-only') throw new CraftProfileError('adoption.release-authority');
}

function validateSharedPackages(packages) {
  if (!Array.isArray(packages)) throw new CraftProfileError('adoption.shared-packages');
  const ids = new Set();
  for (const item of packages) {
    exact(item, ['id', 'composerPackage', 'relationship', 'editBoundary'], 'adoption.shared-package');
    id(item.id, 'adoption.shared-package-id');
    if (ids.has(item.id)) throw new CraftProfileError('adoption.shared-package-duplicate');
    ids.add(item.id);
    if (typeof item.composerPackage !== 'string' || !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/u.test(item.composerPackage)) throw new CraftProfileError('adoption.shared-package-name');
    if (!['required', 'optional'].includes(item.relationship)) throw new CraftProfileError('adoption.shared-package-relationship');
    if (item.editBoundary !== 'separate-target-and-authority') throw new CraftProfileError('adoption.shared-package-boundary');
  }
}

function validateRecipe(recipe) {
  exact(recipe, ['id', 'classification', 'runner', 'argv', 'requiredWhen', 'evidenceEligible', 'candidateDefinitionTrust', 'candidateInputs'], 'adoption.recipe');
  id(recipe.id, 'adoption.recipe-id');
  if (!['check', 'mutating-action', 'checkpoint'].includes(recipe.classification)) throw new CraftProfileError('adoption.recipe-classification');
  if (!['ddev', 'candidate-file'].includes(recipe.runner)) throw new CraftProfileError('adoption.recipe-runner');
  if (!Array.isArray(recipe.argv) || recipe.argv.length === 0) throw new CraftProfileError('adoption.recipe-argv');
  for (const token of recipe.argv) text(token, 'adoption.recipe-token');
  if (recipe.argv.some((token) => /[;&|`\n\r]/u.test(token))) throw new CraftProfileError('adoption.recipe-shell');
  if (!['always', 'meaningful-tests', 'change-set-completion', 'style-repair-only', 'push-merge-release', 'explicit-sync-authority'].includes(recipe.requiredWhen)) throw new CraftProfileError('adoption.recipe-required');
  if (typeof recipe.evidenceEligible !== 'boolean') throw new CraftProfileError('adoption.recipe-evidence');
  if (!['not-candidate-owned', 'bind-composer-script-closure-before-authority', 'bind-candidate-file-before-authority'].includes(recipe.candidateDefinitionTrust)) throw new CraftProfileError('adoption.recipe-trust');
  if (!Array.isArray(recipe.candidateInputs)) throw new CraftProfileError('adoption.recipe-inputs');
  recipe.candidateInputs.forEach(selector);
  if (recipe.classification === 'mutating-action' && recipe.evidenceEligible) throw new CraftProfileError('adoption.recipe-mutating-evidence');
  if (recipe.runner === 'ddev') {
    if (recipe.argv.slice(0, 3).join('\u0000') !== ['exec', '--raw', '--dir'].join('\u0000') || !['{target}', '{workspace}'].includes(recipe.argv[3])) throw new CraftProfileError('adoption.recipe-ddev');
    const isComposer = recipe.argv[4] === 'composer' && typeof recipe.argv[5] === 'string';
    if (isComposer !== (recipe.candidateDefinitionTrust === 'bind-composer-script-closure-before-authority')) throw new CraftProfileError('adoption.recipe-trust');
    if (!isComposer && recipe.candidateDefinitionTrust !== 'not-candidate-owned') throw new CraftProfileError('adoption.recipe-trust');
  } else {
    if (recipe.candidateDefinitionTrust !== 'bind-candidate-file-before-authority') throw new CraftProfileError('adoption.recipe-trust');
    if (recipe.candidateInputs.length !== 1 || recipe.candidateInputs[0].type !== 'literal' || `{target}/${recipe.candidateInputs[0].pattern}` !== recipe.argv[0]) throw new CraftProfileError('adoption.recipe-candidate-file');
  }
}

export function getCraftPluginProfile() {
  return structuredClone(CRAFT_PLUGIN_PROFILE);
}

export function validateCraftPluginProfile(value) {
  const normalized = validateProfile(value);
  if (stableStringify(normalized) !== stableStringify(CRAFT_PLUGIN_PROFILE)) throw new CraftProfileError('craft-profile.profile-invalid');
  return normalized;
}

export function computeCraftPluginProfileDigest(value = CRAFT_PLUGIN_PROFILE) {
  return computeProfileDigest(validateCraftPluginProfile(value));
}

export function validateAdoptionConfig(value) {
  exact(value, ['format', 'version', 'id', 'records', 'selectors', 'localization', 'workflowPolicy', 'sharedPackages', 'checkRecipes'], 'adoption.invalid');
  if (value.format !== ADOPTION_FORMAT || value.version !== VERSION) throw new CraftProfileError('adoption.version');
  id(value.id, 'adoption.id');
  validateRecords(value.records);
  validateSelectors(value.selectors);
  validateLocalization(value.localization);
  validatePolicy(value.workflowPolicy);
  validateSharedPackages(value.sharedPackages);
  if (!Array.isArray(value.checkRecipes) || value.checkRecipes.length === 0) throw new CraftProfileError('adoption.recipes');
  const recipeIds = new Set();
  for (const recipe of value.checkRecipes) {
    validateRecipe(recipe);
    if (recipeIds.has(recipe.id)) throw new CraftProfileError('adoption.recipe-duplicate');
    recipeIds.add(recipe.id);
  }
  for (const required of ['composer-ci', 'composer-ci-full', 'composer-quality-gate', 'composer-fix-cs', 'act-quality-gates']) {
    if (!recipeIds.has(required)) throw new CraftProfileError('adoption.recipe-required-missing');
  }
  return canonicalize(value);
}

export function digestRecord(value) {
  return `sha256:${createHash('sha256').update(stableStringify(value)).digest('hex')}`;
}

export function computeAdoptionConfigDigest(value) {
  return digestRecord(validateAdoptionConfig(value));
}

export function validateAdoptionReport(value) {
  exact(value, ['format', 'version', 'adoptionConfigId', 'adoptionConfigDigest', 'target', 'repository', 'release', 'records', 'capabilities', 'sharedDependencies'], 'report.invalid');
  if (value.format !== REPORT_FORMAT || value.version !== VERSION) throw new CraftProfileError('report.version');
  id(value.adoptionConfigId, 'report.config-id');
  if (!DIGEST_PATTERN.test(value.adoptionConfigDigest)) throw new CraftProfileError('report.config-digest');
  exact(value.target, ['composerPackage', 'craftHandle'], 'report.target');
  if (!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/u.test(value.target.composerPackage)) throw new CraftProfileError('report.package');
  id(value.target.craftHandle, 'report.handle');
  exact(value.repository, ['independent', 'initialSnapshot'], 'report.repository');
  if (value.repository.independent !== true || !SNAPSHOT_PATTERN.test(value.repository.initialSnapshot)) throw new CraftProfileError('report.repository');
  exact(value.release, ['classification', 'preReleaseMarkerPresent', 'applicableAuditRecord', 'legacyMigrationRequired'], 'report.release');
  if (!['pre-release', 'published'].includes(value.release.classification) || typeof value.release.preReleaseMarkerPresent !== 'boolean' || typeof value.release.legacyMigrationRequired !== 'boolean') throw new CraftProfileError('report.release');
  if ((value.release.classification === 'pre-release') !== value.release.preReleaseMarkerPresent) throw new CraftProfileError('report.release-classification');
  portablePath(value.release.applicableAuditRecord);
  exact(value.records, ['canonical', 'conditional'], 'report.records');
  if (!Array.isArray(value.records.canonical) || value.records.canonical.length !== CANONICAL_RECORD_KINDS.length) throw new CraftProfileError('report.records');
  for (const [index, record] of value.records.canonical.entries()) {
    exact(record, ['kind', 'path', 'exists', 'ignored', 'size', 'digest'], 'report.record');
    if (record.kind !== CANONICAL_RECORD_KINDS[index]) throw new CraftProfileError('report.record-kind');
    portablePath(record.path);
    if (typeof record.exists !== 'boolean' || ![true, false, null].includes(record.ignored)) throw new CraftProfileError('report.record-state');
    if (record.exists) {
      if (!Number.isSafeInteger(record.size) || record.size < 0 || !DIGEST_PATTERN.test(record.digest)) throw new CraftProfileError('report.record-content');
    } else if (record.size !== null || record.digest !== null || record.ignored !== null) throw new CraftProfileError('report.record-absent');
  }
  if (!Array.isArray(value.records.conditional)) throw new CraftProfileError('report.conditional-records');
  const conditionalKeys = new Set();
  let priorConditionalKey = null;
  for (const record of value.records.conditional) {
    exact(record, ['mappingId', 'path', 'ignored', 'size', 'digest'], 'report.conditional-record');
    id(record.mappingId, 'report.conditional-id');
    portablePath(record.path);
    if (typeof record.ignored !== 'boolean' || !Number.isSafeInteger(record.size) || record.size < 0 || !DIGEST_PATTERN.test(record.digest)) throw new CraftProfileError('report.conditional-state');
    const key = `${record.mappingId}\u0000${record.path}`;
    if (conditionalKeys.has(key) || (priorConditionalKey !== null && priorConditionalKey >= key)) throw new CraftProfileError('report.conditional-order');
    conditionalKeys.add(key);
    priorConditionalKey = key;
  }
  exact(value.capabilities, ['documentation', 'localization', 'publicMetadata', 'composerScripts', 'candidateInputs'], 'report.capabilities');
  for (const name of ['documentation', 'localization', 'publicMetadata']) if (typeof value.capabilities[name] !== 'boolean') throw new CraftProfileError('report.capability');
  exact(value.capabilities.composerScripts, ['ci', 'ciFull', 'qualityGate', 'fixCs'], 'report.scripts');
  for (const state of Object.values(value.capabilities.composerScripts)) {
    exact(state, ['declared', 'definitionDigest', 'composerAliasClosureDigest'], 'report.script-state');
    if (typeof state.declared !== 'boolean') throw new CraftProfileError('report.script-state');
    if (state.declared) {
      if (!DIGEST_PATTERN.test(state.definitionDigest) || !DIGEST_PATTERN.test(state.composerAliasClosureDigest)) throw new CraftProfileError('report.script-digest');
    } else if (state.definitionDigest !== null || state.composerAliasClosureDigest !== null) throw new CraftProfileError('report.script-absent');
  }
  if (!Array.isArray(value.capabilities.candidateInputs)) throw new CraftProfileError('report.candidate-inputs');
  const candidateKeys = new Set();
  let priorCandidateKey = null;
  for (const file of value.capabilities.candidateInputs) {
    exact(file, ['recipeId', 'path', 'digest'], 'report.candidate-input');
    id(file.recipeId, 'report.candidate-input-id');
    portablePath(file.path);
    if (!DIGEST_PATTERN.test(file.digest)) throw new CraftProfileError('report.candidate-input-digest');
    const key = `${file.recipeId}\u0000${file.path}`;
    if (candidateKeys.has(key) || (priorCandidateKey !== null && priorCandidateKey >= key)) throw new CraftProfileError('report.candidate-input-order');
    candidateKeys.add(key);
    priorCandidateKey = key;
  }
  if (!Array.isArray(value.sharedDependencies)) throw new CraftProfileError('report.shared');
  let priorSharedId = null;
  for (const dependency of value.sharedDependencies) {
    exact(dependency, ['id', 'composerPackage', 'declared', 'relationship', 'editBoundary'], 'report.shared-item');
    id(dependency.id, 'report.shared-id');
    if (!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/u.test(dependency.composerPackage) || !['required', 'optional'].includes(dependency.relationship)) throw new CraftProfileError('report.shared-shape');
    if (typeof dependency.declared !== 'boolean' || dependency.editBoundary !== 'separate-target-and-authority') throw new CraftProfileError('report.shared-boundary');
    if (priorSharedId !== null && priorSharedId >= dependency.id) throw new CraftProfileError('report.shared-order');
    priorSharedId = dependency.id;
  }
  return canonicalize(value);
}

export function validateReportAgainstAdoptionConfig(report, adoptionConfig) {
  const normalizedReport = validateAdoptionReport(report);
  const config = validateAdoptionConfig(adoptionConfig);
  if (normalizedReport.adoptionConfigId !== config.id || normalizedReport.adoptionConfigDigest !== computeAdoptionConfigDigest(config)) throw new CraftProfileError('report.config-mismatch');
  const canonical = config.records.canonical;
  const expectedPaths = [
    canonical.audit.legacy,
    canonical.audit.postRelease,
    canonical.audit.preRelease,
    canonical.documentation.status,
    canonical.documentation.sourceInventory,
    canonical.localization.status,
    canonical.planning.plan,
    canonical.release.checklist,
    canonical.planning.todo,
  ];
  if (normalizedReport.records.canonical.some((record, index) => record.path !== expectedPaths[index])) throw new CraftProfileError('report.record-mapping-mismatch');
  const expectedAuditPath = normalizedReport.release.classification === 'pre-release' ? canonical.audit.preRelease : canonical.audit.postRelease;
  if (normalizedReport.release.applicableAuditRecord !== expectedAuditPath) throw new CraftProfileError('report.audit-mapping-mismatch');
  const conditional = new Map(config.records.conditional.map((mapping) => [mapping.id, mapping]));
  for (const record of normalizedReport.records.conditional) {
    const mapping = conditional.get(record.mappingId);
    if (mapping === undefined || !selectorMatches(record.path, mapping.selector)) throw new CraftProfileError('report.conditional-mapping-mismatch');
  }
  const expectedShared = [...config.sharedPackages].sort((left, right) => compareStrings(left.id, right.id));
  if (normalizedReport.sharedDependencies.length !== expectedShared.length) throw new CraftProfileError('report.shared-mapping-mismatch');
  for (const [index, observed] of normalizedReport.sharedDependencies.entries()) {
    const expected = expectedShared[index];
    if (observed.id !== expected.id || observed.composerPackage !== expected.composerPackage || observed.relationship !== expected.relationship || observed.editBoundary !== expected.editBoundary) throw new CraftProfileError('report.shared-mapping-mismatch');
  }
  const recipes = new Map(config.checkRecipes.map((recipe) => [recipe.id, recipe]));
  for (const input of normalizedReport.capabilities.candidateInputs) {
    const recipe = recipes.get(input.recipeId);
    if (recipe === undefined || !recipe.candidateInputs.some((candidateSelector) => selectorMatches(input.path, candidateSelector))) throw new CraftProfileError('report.candidate-mapping-mismatch');
  }
  return normalizedReport;
}

const COMPOSER_CAPABILITY_BY_SCRIPT = Object.freeze({ci: 'ci', 'ci:full': 'ciFull', 'quality-gate': 'qualityGate', 'fix-cs': 'fixCs'});

function commitmentForRecipe(recipe, report) {
  const candidateInputs = [];
  if (recipe.candidateDefinitionTrust === 'bind-composer-script-closure-before-authority') {
    const scriptId = recipe.argv[5];
    const capabilityName = COMPOSER_CAPABILITY_BY_SCRIPT[scriptId];
    const capability = report.capabilities.composerScripts[capabilityName];
    if (capability === undefined || !capability.declared) throw new CraftProfileError('authority.composer-script-missing');
    candidateInputs.push({type: 'composer-definition-alias-closure', identifier: scriptId, digest: capability.composerAliasClosureDigest});
  }
  const observedInputs = report.capabilities.candidateInputs.filter(({recipeId}) => recipeId === recipe.id);
  for (const candidateSelector of recipe.candidateInputs) {
    if (!observedInputs.some(({path}) => selectorMatches(path, candidateSelector))) throw new CraftProfileError('authority.candidate-input-missing');
  }
  for (const candidate of observedInputs) candidateInputs.push({type: 'candidate-file', identifier: candidate.path, digest: candidate.digest});
  candidateInputs.sort((left, right) => compareStrings(`${left.type}\u0000${left.identifier}`, `${right.type}\u0000${right.identifier}`));
  return canonicalize({candidateInputs, id: recipe.id, recipeDigest: digestRecord(recipe)});
}

function requiredRecipeMinimum(config, completionIntent, meaningfulTests) {
  if (!['assessment-only', 'package-change-set', 'checkpoint'].includes(completionIntent)) throw new CraftProfileError('authority.completion-intent');
  if (!['required', 'not-applicable'].includes(meaningfulTests)) throw new CraftProfileError('authority.meaningful-tests');
  if (completionIntent === 'assessment-only' && meaningfulTests !== 'not-applicable') throw new CraftProfileError('authority.meaningful-tests');
  const result = new Set(config.checkRecipes.filter(({requiredWhen}) => requiredWhen === 'always').map(({id: recipeId}) => recipeId));
  if (completionIntent !== 'assessment-only') {
    for (const recipe of config.checkRecipes.filter(({requiredWhen}) => requiredWhen === 'change-set-completion')) result.add(recipe.id);
  }
  if (completionIntent === 'checkpoint') {
    for (const recipe of config.checkRecipes.filter(({requiredWhen}) => requiredWhen === 'push-merge-release')) result.add(recipe.id);
  }
  if (meaningfulTests === 'required') {
    for (const recipe of config.checkRecipes.filter(({requiredWhen}) => requiredWhen === 'meaningful-tests')) result.add(recipe.id);
  }
  return result;
}

function buildExternalCoordination(config, workflowId, decisions, completionIntent) {
  if (!Array.isArray(decisions)) throw new CraftProfileError('authority.external-decisions');
  const mappings = config.records.externalCoordination.filter((mapping) => mapping.workflowId === workflowId).sort((left, right) => compareStrings(left.id, right.id));
  const byId = new Map();
  for (const decision of decisions) {
    exact(decision, ['id', 'status', 'evidenceDigest'], 'authority.external-decision');
    id(decision.id, 'authority.external-id');
    if (byId.has(decision.id) || !['resolved', 'not-applicable', 'unresolved'].includes(decision.status)) throw new CraftProfileError('authority.external-decision');
    if (decision.status === 'resolved' ? !DIGEST_PATTERN.test(decision.evidenceDigest) : decision.evidenceDigest !== null) throw new CraftProfileError('authority.external-evidence');
    if (decision.status === 'unresolved' && completionIntent !== 'assessment-only') throw new CraftProfileError('authority.external-unresolved');
    byId.set(decision.id, decision);
  }
  if (byId.size !== mappings.length) throw new CraftProfileError('authority.external-decisions');
  return mappings.map((mapping) => {
    const decision = byId.get(mapping.id);
    if (decision === undefined) throw new CraftProfileError('authority.external-decisions');
    return {
      boundary: mapping.boundary,
      evidenceDigest: decision.evidenceDigest,
      id: mapping.id,
      selectorDigest: digestRecord(mapping.selector),
      status: decision.status,
      targetId: mapping.targetId,
    };
  });
}

export function buildDomainAuthorityPayload({
  profile,
  adoptionConfig,
  report,
  workflowId,
  phase,
  mode,
  completionIntent,
  meaningfulTests,
  requiredCheckRecipeIds,
  externalCoordinationDecisions,
}) {
  const normalizedProfile = validateCraftPluginProfile(profile);
  const config = validateAdoptionConfig(adoptionConfig);
  const normalizedReport = validateReportAgainstAdoptionConfig(report, config);
  if (!WORKFLOW_IDS.includes(workflowId)) throw new CraftProfileError('authority.workflow');
  const phases = workflowId === 'audit' ? config.workflowPolicy.audit.phases : ['not-applicable'];
  if (!phases.includes(phase)) throw new CraftProfileError('authority.phase');
  const expectedAuditPhase = normalizedReport.release.classification === 'pre-release' ? 'pre-release' : 'post-release';
  if (workflowId === 'audit' && phase !== expectedAuditPhase) throw new CraftProfileError('authority.phase-classification');
  const modes = workflowId === 'audit' ? MODES.audit : config.workflowPolicy[workflowId].modes;
  if (!modes.includes(mode)) throw new CraftProfileError('authority.mode');
  if (workflowId === 'audit') {
    if (normalizedReport.release.legacyMigrationRequired && mode !== 'legacy-migration') throw new CraftProfileError('authority.legacy-migration-required');
    if (!normalizedReport.release.legacyMigrationRequired && mode === 'legacy-migration') throw new CraftProfileError('authority.legacy-migration-not-required');
  }
  if (!Array.isArray(requiredCheckRecipeIds) || new Set(requiredCheckRecipeIds).size !== requiredCheckRecipeIds.length) throw new CraftProfileError('authority.recipes');
  const recipes = new Map(config.checkRecipes.map((recipe) => [recipe.id, recipe]));
  const selectedRecipes = [];
  for (const recipeId of requiredCheckRecipeIds) {
    id(recipeId, 'authority.recipe-id');
    const recipe = recipes.get(recipeId);
    if (recipe === undefined || !recipe.evidenceEligible || recipe.classification === 'mutating-action') throw new CraftProfileError('authority.recipe-ineligible');
    selectedRecipes.push(recipe);
  }
  const minimum = requiredRecipeMinimum(config, completionIntent, meaningfulTests);
  for (const recipeId of minimum) if (!requiredCheckRecipeIds.includes(recipeId)) throw new CraftProfileError('authority.recipe-minimum');
  if (meaningfulTests === 'required' && !normalizedReport.capabilities.composerScripts.ciFull.declared) throw new CraftProfileError('authority.meaningful-tests-unavailable');
  const recipeCommitments = selectedRecipes.map((recipe) => commitmentForRecipe(recipe, normalizedReport)).sort((left, right) => compareStrings(left.id, right.id));
  const externalCoordination = buildExternalCoordination(config, workflowId, externalCoordinationDecisions, completionIntent);
  return canonicalize({
    adoptionConfig: {digest: computeAdoptionConfigDigest(config), id: config.id},
    adoptionReportDigest: digestRecord(normalizedReport),
    externalCoordination,
    format: DOMAIN_AUTHORITY_FORMAT,
    localRecords: normalizedReport.records,
    plugin: normalizedReport.target,
    profile: {digest: computeCraftPluginProfileDigest(normalizedProfile), id: normalizedProfile.id},
    recipeCommitments,
    releaseContext: {
      classification: normalizedReport.release.classification,
      legacyMigrationRequired: normalizedReport.release.legacyMigrationRequired,
    },
    repository: {initialSnapshot: normalizedReport.repository.initialSnapshot},
    requiredCheckRecipeIds: [...requiredCheckRecipeIds].sort(),
    selection: {workflowId, phase, mode, completionIntent, meaningfulTests},
    version: VERSION,
  });
}

export function validateDomainAuthorityPayload(value) {
  exact(value, ['format', 'version', 'adoptionConfig', 'adoptionReportDigest', 'externalCoordination', 'profile', 'selection', 'plugin', 'releaseContext', 'repository', 'localRecords', 'requiredCheckRecipeIds', 'recipeCommitments'], 'authority.invalid');
  if (value.format !== DOMAIN_AUTHORITY_FORMAT || value.version !== VERSION) throw new CraftProfileError('authority.version');
  exact(value.adoptionConfig, ['digest', 'id'], 'authority.config');
  exact(value.profile, ['digest', 'id'], 'authority.profile');
  if (!DIGEST_PATTERN.test(value.adoptionConfig.digest) || !DIGEST_PATTERN.test(value.profile.digest)) throw new CraftProfileError('authority.digest');
  if (!DIGEST_PATTERN.test(value.adoptionReportDigest)) throw new CraftProfileError('authority.report-digest');
  id(value.adoptionConfig.id, 'authority.config-id');
  if (value.profile.id !== 'craft-plugin') throw new CraftProfileError('authority.profile-id');
  exact(value.selection, ['workflowId', 'phase', 'mode', 'completionIntent', 'meaningfulTests'], 'authority.selection');
  if (!WORKFLOW_IDS.includes(value.selection.workflowId)) throw new CraftProfileError('authority.workflow');
  if (!['assessment-only', 'package-change-set', 'checkpoint'].includes(value.selection.completionIntent) || !['required', 'not-applicable'].includes(value.selection.meaningfulTests)) throw new CraftProfileError('authority.selection-policy');
  if (value.selection.completionIntent === 'assessment-only' && value.selection.meaningfulTests !== 'not-applicable') throw new CraftProfileError('authority.selection-policy');
  const allowedModes = value.selection.workflowId === 'audit' ? MODES.audit : MODES[value.selection.workflowId];
  if (!allowedModes.includes(value.selection.mode)) throw new CraftProfileError('authority.mode');
  if (value.selection.workflowId === 'audit') {
    if (!['pre-release', 'post-release'].includes(value.selection.phase)) throw new CraftProfileError('authority.phase');
  } else if (value.selection.phase !== 'not-applicable') throw new CraftProfileError('authority.phase');
  exact(value.plugin, ['composerPackage', 'craftHandle'], 'authority.plugin');
  if (!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/u.test(value.plugin.composerPackage)) throw new CraftProfileError('authority.package');
  id(value.plugin.craftHandle, 'authority.handle');
  exact(value.repository, ['initialSnapshot'], 'authority.repository');
  if (!SNAPSHOT_PATTERN.test(value.repository.initialSnapshot)) throw new CraftProfileError('authority.snapshot');
  exact(value.releaseContext, ['classification', 'legacyMigrationRequired'], 'authority.release-context');
  if (!['pre-release', 'published'].includes(value.releaseContext.classification) || typeof value.releaseContext.legacyMigrationRequired !== 'boolean') throw new CraftProfileError('authority.release-context');
  if (value.selection.workflowId === 'audit') {
    const expectedPhase = value.releaseContext.classification === 'pre-release' ? 'pre-release' : 'post-release';
    if (value.selection.phase !== expectedPhase) throw new CraftProfileError('authority.phase-classification');
    if (value.releaseContext.legacyMigrationRequired !== (value.selection.mode === 'legacy-migration')) throw new CraftProfileError('authority.legacy-boundary');
  }
  exact(value.localRecords, ['canonical', 'conditional'], 'authority.records');
  if (!Array.isArray(value.localRecords.canonical) || value.localRecords.canonical.length !== CANONICAL_RECORD_KINDS.length) throw new CraftProfileError('authority.records');
  for (const [index, record] of value.localRecords.canonical.entries()) {
    exact(record, ['kind', 'path', 'exists', 'ignored', 'size', 'digest'], 'authority.record');
    if (record.kind !== CANONICAL_RECORD_KINDS[index]) throw new CraftProfileError('authority.record-kind');
    portablePath(record.path);
    if (typeof record.exists !== 'boolean' || ![true, false, null].includes(record.ignored)) throw new CraftProfileError('authority.record-state');
    if (record.exists) {
      if (!Number.isSafeInteger(record.size) || record.size < 0 || !DIGEST_PATTERN.test(record.digest)) throw new CraftProfileError('authority.record-content');
    } else if (record.size !== null || record.digest !== null || record.ignored !== null) throw new CraftProfileError('authority.record-absent');
  }
  if (!Array.isArray(value.localRecords.conditional)) throw new CraftProfileError('authority.conditional-records');
  let priorConditional = null;
  for (const record of value.localRecords.conditional) {
    exact(record, ['mappingId', 'path', 'ignored', 'size', 'digest'], 'authority.conditional-record');
    id(record.mappingId, 'authority.conditional-id');
    portablePath(record.path);
    if (typeof record.ignored !== 'boolean' || !Number.isSafeInteger(record.size) || record.size < 0 || !DIGEST_PATTERN.test(record.digest)) throw new CraftProfileError('authority.conditional-state');
    const key = `${record.mappingId}\u0000${record.path}`;
    if (priorConditional !== null && priorConditional >= key) throw new CraftProfileError('authority.conditional-order');
    priorConditional = key;
  }
  if (
    !Array.isArray(value.requiredCheckRecipeIds) ||
    value.requiredCheckRecipeIds.some((entry) => typeof entry !== 'string' || !ID_PATTERN.test(entry)) ||
    new Set(value.requiredCheckRecipeIds).size !== value.requiredCheckRecipeIds.length ||
    value.requiredCheckRecipeIds.some((entry, index, values) => index > 0 && values[index - 1] >= entry)
  ) throw new CraftProfileError('authority.recipes');
  if (!Array.isArray(value.recipeCommitments) || value.recipeCommitments.length !== value.requiredCheckRecipeIds.length) throw new CraftProfileError('authority.recipe-commitments');
  for (const [index, commitment] of value.recipeCommitments.entries()) {
    exact(commitment, ['id', 'recipeDigest', 'candidateInputs'], 'authority.recipe-commitment');
    if (commitment.id !== value.requiredCheckRecipeIds[index] || !DIGEST_PATTERN.test(commitment.recipeDigest) || !Array.isArray(commitment.candidateInputs)) throw new CraftProfileError('authority.recipe-commitment');
    let priorInput = null;
    for (const input of commitment.candidateInputs) {
      exact(input, ['type', 'identifier', 'digest'], 'authority.recipe-input');
      if (!['composer-definition-alias-closure', 'candidate-file'].includes(input.type) || typeof input.identifier !== 'string' || input.identifier.trim() !== input.identifier || !SAFE_TEXT.test(input.identifier) || !DIGEST_PATTERN.test(input.digest)) throw new CraftProfileError('authority.recipe-input');
      if (input.type === 'candidate-file') portablePath(input.identifier);
      else id(input.identifier, 'authority.recipe-input-identifier');
      const key = `${input.type}\u0000${input.identifier}`;
      if (priorInput !== null && priorInput >= key) throw new CraftProfileError('authority.recipe-input-order');
      priorInput = key;
    }
  }
  if (!Array.isArray(value.externalCoordination)) throw new CraftProfileError('authority.external');
  let priorExternalId = null;
  for (const entry of value.externalCoordination) {
    exact(entry, ['id', 'targetId', 'selectorDigest', 'boundary', 'status', 'evidenceDigest'], 'authority.external-entry');
    id(entry.id, 'authority.external-id');
    id(entry.targetId, 'authority.external-target');
    if (priorExternalId !== null && priorExternalId >= entry.id || !DIGEST_PATTERN.test(entry.selectorDigest) || entry.boundary !== 'separate-authorized-target-or-external-evidence' || !['resolved', 'not-applicable', 'unresolved'].includes(entry.status)) throw new CraftProfileError('authority.external-entry');
    if (entry.status === 'resolved' ? !DIGEST_PATTERN.test(entry.evidenceDigest) : entry.evidenceDigest !== null) throw new CraftProfileError('authority.external-evidence');
    if (entry.status === 'unresolved' && value.selection.completionIntent !== 'assessment-only') throw new CraftProfileError('authority.external-unresolved');
    priorExternalId = entry.id;
  }
  return canonicalize(value);
}

export function verifyRecipeCommitmentsAgainstReport({authorityPayload, adoptionConfig, report}) {
  const authority = validateDomainAuthorityPayload(authorityPayload);
  const config = validateAdoptionConfig(adoptionConfig);
  const normalizedReport = validateReportAgainstAdoptionConfig(report, config);
  if (authority.adoptionConfig.id !== config.id || authority.adoptionConfig.digest !== computeAdoptionConfigDigest(config)) throw new CraftProfileError('commitment.config-mismatch');
  if (stableStringify(authority.plugin) !== stableStringify(normalizedReport.target)) throw new CraftProfileError('commitment.plugin-mismatch');
  const recipes = new Map(config.checkRecipes.map((recipe) => [recipe.id, recipe]));
  const resultCommitments = authority.requiredCheckRecipeIds.map((recipeId) => {
    const recipe = recipes.get(recipeId);
    if (recipe === undefined || !recipe.evidenceEligible || recipe.classification === 'mutating-action') throw new CraftProfileError('commitment.recipe-missing');
    return commitmentForRecipe(recipe, normalizedReport);
  }).sort((left, right) => compareStrings(left.id, right.id));
  if (stableStringify(resultCommitments) !== stableStringify(authority.recipeCommitments)) throw new CraftProfileError('commitment.candidate-changed');
  return canonicalize({resultSnapshot: normalizedReport.repository.initialSnapshot, valid: true});
}

export function computeDomainAuthorityDigest(value) {
  return digestRecord(validateDomainAuthorityPayload(value));
}

export {selector as validateTypedSelector};
