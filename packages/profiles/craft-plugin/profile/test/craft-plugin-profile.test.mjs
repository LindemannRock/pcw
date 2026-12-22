/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {stableStringify} from '@proof-carrying-workflows/kernel';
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
  validateTypedSelector,
} from '../src/index.mjs';
import {inspectCraftPluginTarget, verifyResultCandidateCommitments} from '../src/inspection.mjs';

const execFileAsync = promisify(execFile);
const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function exampleConfig() {
  return JSON.parse(await readFile(join(packageRoot, 'examples/adoption.json'), 'utf8'));
}

async function git(cwd, args) {
  return execFileAsync('git', args, {cwd, encoding: 'utf8'});
}

async function fixture({preRelease = true, scripts = true, legacy = true} = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-craft-profile.')));
  const target = join(root, 'packages', 'example-plugin');
  await mkdir(target, {recursive: true});
  await git(target, ['init', '--quiet']);
  await git(target, ['config', 'user.email', 'pcw@example.invalid']);
  await git(target, ['config', 'user.name', 'PCW Test']);
  const composer = {
    name: 'example-vendor/craft-example',
    type: 'craft-plugin',
    require: {'example-vendor/craft-plugin-base': '^1.0'},
    scripts: scripts ? {
      ci: 'phpstan',
      'ci:full': ['@ci', '@test'],
      'quality-gate': 'node scripts/gate.mjs',
      'fix-cs': 'ecs check --fix',
    } : {},
    extra: {handle: 'example-plugin'},
  };
  await writeFile(join(target, 'composer.json'), stableStringify(composer));
  await writeFile(join(target, 'README.md'), `# Example\n${preRelease ? '\n## ⚠️ Pre-Release\n' : ''}`);
  await writeFile(join(target, '.gitignore'), '/.internal/\n');
  await mkdir(join(target, 'src/translations/en'), {recursive: true});
  await mkdir(join(target, 'docs'), {recursive: true});
  await mkdir(join(target, 'scripts'), {recursive: true});
  await writeFile(join(target, 'src/Plugin.php'), '<?php\n');
  await writeFile(join(target, 'src/translations/en/example.php'), '<?php return [];\n');
  await writeFile(join(target, 'docs/index.md'), '# Docs\n');
  await writeFile(join(target, 'scripts/act-quality-gates'), '#!/bin/sh\nexit 0\n');
  await writeFile(join(target, 'scripts/quality-gate.mjs'), 'process.exit(0);\n');
  await writeFile(join(target, 'phpstan.neon'), 'parameters: {}\n');
  await writeFile(join(target, 'ecs.php'), '<?php return null;\n');
  await writeFile(join(target, 'phpunit.xml.dist'), '<phpunit/>\n');
  await mkdir(join(target, '.internal/audit'), {recursive: true});
  await mkdir(join(target, '.internal/audit/evidence'), {recursive: true});
  await mkdir(join(target, '.internal/docs'), {recursive: true});
  const records = [
    ['.internal/audit/pre-release.md', 'pre-release audit\n'],
    ['.internal/audit/post-release.md', 'post-release audit\n'],
    ['.internal/docs/audit.md', 'Docs-current: NO\n'],
    ['.internal/docs/source-inventory.md', '# Source inventory\n'],
    ['.internal/translations.md', 'Translation-final: NO\n'],
    ['.internal/release-checklist.md', 'Release-ready: NO\n'],
    ['.internal/todo.md', '# Todo\n'],
    ['.internal/plan.md', '# Plan\n'],
  ];
  if (legacy) records.push(['.internal/audit.md', 'legacy audit\n']);
  records.push(['.internal/audit/evidence/scan.md', '# Evidence\n']);
  for (const [path, contents] of records) await writeFile(join(target, path), contents);
  await git(target, ['add', '.']);
  await git(target, ['commit', '--quiet', '-m', 'fixture']);
  return {root, target, pluginTarget: 'packages/example-plugin', config: await exampleConfig()};
}

async function withFixture(options, callback) {
  const value = await fixture(options);
  try { return await callback(value); } finally { await rm(value.root, {recursive: true, force: true}); }
}

test('canonical profile is exact, strict, deterministic, and declares four workflows only', () => {
  const profile = getCraftPluginProfile();
  assert.deepEqual(profile.workflows.map(({id}) => id), ['audit', 'documentation', 'localization', 'release']);
  assert.deepEqual(validateCraftPluginProfile(profile), profile);
  assert.match(computeCraftPluginProfileDigest(profile), /^sha256:[0-9a-f]{64}$/u);
  assert.throws(() => validateCraftPluginProfile({...profile, extra: true}));
  const changed = structuredClone(profile);
  changed.workflows[0].displayName = 'Different';
  assert.throws(() => validateCraftPluginProfile(changed), {code: 'craft-profile.profile-invalid'});
});

test('adoption config rejects unknown fields, implicit selector guessing, locale gaps, and shell tokens', async () => {
  const config = await exampleConfig();
  assert.equal(validateAdoptionConfig(config).localization.locales.length, 12);
  assert.throws(() => validateAdoptionConfig({...config, unknown: true}), {code: 'adoption.invalid'});
  const selector = structuredClone(config);
  selector.selectors.productSource[0] = {type: 'glob', pattern: 'src/files'};
  assert.throws(() => validateAdoptionConfig(selector), {code: 'adoption.selector-type'});
  const locale = structuredClone(config);
  locale.localization.resources.pop();
  assert.throws(() => validateAdoptionConfig(locale), {code: 'adoption.locale-resource-missing'});
  const shell = structuredClone(config);
  shell.checkRecipes[0].argv.push('ok; unsafe');
  assert.throws(() => validateAdoptionConfig(shell), {code: 'adoption.recipe-shell'});
});

test('locale policy is configurable and twelve locales are not universal', async () => {
  const config = await exampleConfig();
  config.localization.locales = [{id: 'en', state: 'required'}, {id: 'fr', state: 'optional'}];
  config.localization.resources = [
    {locale: 'en', selector: {type: 'glob', pattern: 'src/translations/en/*.php'}},
    {locale: 'fr', selector: {type: 'glob', pattern: 'src/translations/fr/*.php'}},
  ];
  assert.deepEqual(validateAdoptionConfig(config).localization.locales.map(({id}) => id), ['en', 'fr']);
});

test('typed literal and glob selectors fail closed', () => {
  assert.doesNotThrow(() => validateTypedSelector({type: 'literal', pattern: 'README.md'}));
  assert.doesNotThrow(() => validateTypedSelector({type: 'literal', pattern: 'docs/[draft]*?.md'}));
  assert.doesNotThrow(() => validateTypedSelector({type: 'glob', pattern: 'docs/**'}));
  assert.doesNotThrow(() => validateTypedSelector({type: 'glob', pattern: 'docs/*/page-?.md'}));
  assert.throws(() => validateTypedSelector({type: 'literal', pattern: '../README.md'}));
  assert.throws(() => validateTypedSelector({type: 'glob', pattern: '/docs/**'}));
  assert.throws(() => validateTypedSelector({type: 'glob', pattern: 'docs/**draft/page.md'}));
  assert.throws(() => validateTypedSelector({type: 'glob', pattern: 'docs/[draft].md'}));
  assert.throws(() => validateTypedSelector({type: 'glob', pattern: 'docs/{a,b}.md'}));
  assert.throws(() => validateTypedSelector({type: 'guess', pattern: 'docs'}));
});

test('read-only inspection selects pre-release record, detects legacy, ignored records, capabilities, and Base boundary', async () => withFixture({}, async (value) => {
  const report = await inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config});
  assert.equal(report.release.classification, 'pre-release');
  assert.equal(report.release.applicableAuditRecord, '.internal/audit/pre-release.md');
  assert.equal(report.release.legacyMigrationRequired, true);
  assert.deepEqual(report.records.canonical.map(({path}) => path).sort(), [
    '.internal/audit.md',
    '.internal/audit/post-release.md',
    '.internal/audit/pre-release.md',
    '.internal/docs/audit.md',
    '.internal/docs/source-inventory.md',
    '.internal/plan.md',
    '.internal/release-checklist.md',
    '.internal/todo.md',
    '.internal/translations.md',
  ]);
  assert.ok(report.records.canonical.every((record) => record.exists && record.ignored && record.size > 0 && record.digest.startsWith('sha256:')));
  assert.deepEqual(report.records.conditional.map(({mappingId, path}) => ({mappingId, path})), [{mappingId: 'audit-evidence', path: '.internal/audit/evidence/scan.md'}]);
  assert.deepEqual(report.capabilities, {
    candidateInputs: report.capabilities.candidateInputs,
    composerScripts: {
      ci: report.capabilities.composerScripts.ci,
      ciFull: report.capabilities.composerScripts.ciFull,
      fixCs: report.capabilities.composerScripts.fixCs,
      qualityGate: report.capabilities.composerScripts.qualityGate,
    },
    documentation: true,
    localization: true,
    publicMetadata: true,
  });
  assert.deepEqual(report.sharedDependencies, [{
    composerPackage: 'example-vendor/craft-plugin-base',
    declared: true,
    editBoundary: 'separate-target-and-authority',
    id: 'shared-base',
    relationship: 'required',
  }]);
}));

test('published selection uses post-release record and missing legacy is explicit', async () => withFixture({preRelease: false, legacy: false}, async (value) => {
  const report = await inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config});
  assert.equal(report.release.classification, 'published');
  assert.equal(report.release.applicableAuditRecord, '.internal/audit/post-release.md');
  assert.equal(report.release.legacyMigrationRequired, false);
  assert.deepEqual(report.records.canonical.find(({kind}) => kind === 'audit-legacy'), {
    digest: null, exists: false, ignored: null, kind: 'audit-legacy', path: '.internal/audit.md', size: null,
  });
}));

test('reports are deterministic and contain no host paths or raw internal contents', async () => withFixture({}, async (value) => {
  const first = await inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config});
  const second = await inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config});
  assert.equal(stableStringify(first), stableStringify(second));
  const encoded = stableStringify(first);
  assert.equal(encoded.includes(value.root), false);
  assert.equal(encoded.includes('Docs-current: NO'), false);
  assert.equal(encoded.includes('legacy audit'), false);
}));

test('report validation rejects unknown fields, canonical record reordering, and weakened shared boundaries', async () => withFixture({}, async (value) => {
  const report = await inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config});
  assert.throws(() => validateAdoptionReport({...report, extra: true}), {code: 'report.invalid'});
  const reordered = structuredClone(report);
  [reordered.records.canonical[0], reordered.records.canonical[1]] = [reordered.records.canonical[1], reordered.records.canonical[0]];
  assert.throws(() => validateAdoptionReport(reordered), {code: 'report.record-kind'});
  const shared = structuredClone(report);
  shared.sharedDependencies[0].editBoundary = 'plugin-may-edit';
  assert.throws(() => validateAdoptionReport(shared), {code: 'report.shared-boundary'});
  const classification = structuredClone(report);
  classification.release.classification = 'published';
  assert.throws(() => validateAdoptionReport(classification), {code: 'report.release-classification'});
}));

test('inspection ignores inherited Git redirection and never runs candidate quality commands', async () => withFixture({}, async (value) => {
  const previous = process.env.GIT_DIR;
  process.env.GIT_DIR = join(value.root, 'poison.git');
  try {
    const report = await inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config});
    assert.equal(report.target.craftHandle, 'example-plugin');
    await assert.rejects(readFile(join(value.target, 'script-ran')));
  } finally {
    if (previous === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = previous;
  }
}));

test('composer script capability detection reports absence without executing scripts', async () => withFixture({scripts: false}, async (value) => {
  const sentinel = join(value.target, 'script-ran');
  const report = await inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config});
  for (const capability of Object.values(report.capabilities.composerScripts)) assert.deepEqual(capability, {composerAliasClosureDigest: null, declared: false, definitionDigest: null});
  await assert.rejects(readFile(sentinel));
}));

test('containment, symlink target, nested non-independent repository, missing metadata, and symlink records reject', async () => {
  await withFixture({}, async (value) => {
    await assert.rejects(inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: '../escape', adoptionConfig: value.config}), {code: 'target.path-invalid'});
    const link = join(value.root, 'linked-plugin');
    await symlink(value.target, link);
    await assert.rejects(inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: 'linked-plugin', adoptionConfig: value.config}), {code: 'target.directory-invalid'});
  });
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-craft-nested.')));
  try {
    await git(root, ['init', '--quiet']);
    const nested = join(root, 'plugin');
    await mkdir(nested);
    await assert.rejects(inspectCraftPluginTarget({workspaceRoot: root, pluginTarget: 'plugin', adoptionConfig: await exampleConfig()}), {code: 'target.not-independent'});
  } finally { await rm(root, {recursive: true, force: true}); }
  await withFixture({}, async (value) => {
    await rm(join(value.target, 'README.md'));
    await assert.rejects(inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config}), {code: 'target.file-missing'});
  });
  await withFixture({}, async (value) => {
    await rm(join(value.target, '.internal/todo.md'));
    await symlink(join(value.target, 'README.md'), join(value.target, '.internal/todo.md'));
    await assert.rejects(inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config}), {code: 'target.file-unsafe'});
  });
});

test('quality recipes are inert, DDEV argv uses raw --dir, and mutators cannot become evidence', async () => {
  const config = validateAdoptionConfig(await exampleConfig());
  const ci = config.checkRecipes.find(({id}) => id === 'composer-ci');
  assert.deepEqual(ci.argv.slice(0, 4), ['exec', '--raw', '--dir', '{target}']);
  const fix = config.checkRecipes.find(({id}) => id === 'composer-fix-cs');
  assert.equal(fix.classification, 'mutating-action');
  assert.equal(fix.evidenceEligible, false);
  const act = config.checkRecipes.find(({id}) => id === 'act-quality-gates');
  assert.equal(act.candidateDefinitionTrust, 'bind-candidate-file-before-authority');
  const unsafe = structuredClone(config);
  unsafe.checkRecipes.find(({id}) => id === 'composer-fix-cs').evidenceEligible = true;
  assert.throws(() => validateAdoptionConfig(unsafe), {code: 'adoption.recipe-mutating-evidence'});
});

test('domain authority binds profile, config, inspection, selection, plugin snapshot, record digests, and eligible recipes', async () => withFixture({legacy: false}, async (value) => {
  const profile = getCraftPluginProfile();
  const report = await inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config});
  const payload = buildDomainAuthorityPayload({
    profile,
    adoptionConfig: value.config,
    report,
    workflowId: 'audit',
    phase: 'pre-release',
    mode: 'complete',
    completionIntent: 'package-change-set',
    meaningfulTests: 'required',
    requiredCheckRecipeIds: ['composer-quality-gate', 'composer-ci', 'composer-ci-full'],
    externalCoordinationDecisions: [],
  });
  assert.deepEqual(payload.requiredCheckRecipeIds, ['composer-ci', 'composer-ci-full', 'composer-quality-gate']);
  assert.equal(payload.profile.digest, computeCraftPluginProfileDigest(profile));
  assert.equal(payload.adoptionConfig.digest, computeAdoptionConfigDigest(value.config));
  assert.equal(validateDomainAuthorityPayload(payload).repository.initialSnapshot, report.repository.initialSnapshot);
  const digest = computeDomainAuthorityDigest(payload);
  const changedSelection = structuredClone(payload);
  changedSelection.selection.mode = 'targeted';
  assert.notEqual(computeDomainAuthorityDigest(changedSelection), digest);
  const changedRecord = structuredClone(payload);
  changedRecord.localRecords.canonical[1].digest = `sha256:${'a'.repeat(64)}`;
  assert.notEqual(computeDomainAuthorityDigest(changedRecord), digest);
  await writeFile(join(value.target, '.internal/todo.md'), 'changed ignored lifecycle record\n');
  const recordChangedReport = await inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config});
  assert.equal(recordChangedReport.repository.initialSnapshot, report.repository.initialSnapshot);
  const recordChangedPayload = buildDomainAuthorityPayload({
    profile, adoptionConfig: value.config, report: recordChangedReport, workflowId: 'audit', phase: 'pre-release', mode: 'complete', completionIntent: 'package-change-set', meaningfulTests: 'required', requiredCheckRecipeIds: ['composer-quality-gate', 'composer-ci', 'composer-ci-full'], externalCoordinationDecisions: [],
  });
  assert.notEqual(computeDomainAuthorityDigest(recordChangedPayload), digest);
  await writeFile(join(value.target, 'src/Plugin.php'), '<?php // changed\n');
  const sourceChangedReport = await inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config});
  assert.notEqual(sourceChangedReport.repository.initialSnapshot, report.repository.initialSnapshot);
  const sourceChangedPayload = buildDomainAuthorityPayload({
    profile, adoptionConfig: value.config, report: sourceChangedReport, workflowId: 'audit', phase: 'pre-release', mode: 'complete', completionIntent: 'package-change-set', meaningfulTests: 'required', requiredCheckRecipeIds: ['composer-quality-gate', 'composer-ci', 'composer-ci-full'], externalCoordinationDecisions: [],
  });
  assert.notEqual(computeDomainAuthorityDigest(sourceChangedPayload), digest);
  assert.throws(() => buildDomainAuthorityPayload({...{
    profile, adoptionConfig: value.config, report, workflowId: 'audit', phase: 'pre-release', mode: 'complete', completionIntent: 'assessment-only', meaningfulTests: 'not-applicable', externalCoordinationDecisions: []},
    requiredCheckRecipeIds: ['composer-fix-cs'],
  }), {code: 'authority.recipe-ineligible'});
  assert.throws(() => validateDomainAuthorityPayload({...payload, unexpected: true}), {code: 'authority.invalid'});
  const inconsistentSelection = structuredClone(payload);
  inconsistentSelection.selection.completionIntent = 'assessment-only';
  inconsistentSelection.selection.meaningfulTests = 'required';
  assert.throws(() => validateDomainAuthorityPayload(inconsistentSelection), {code: 'authority.selection-policy'});
  const reversedCommitments = structuredClone(payload);
  reversedCommitments.recipeCommitments.reverse();
  assert.throws(() => validateDomainAuthorityPayload(reversedCommitments), {code: 'authority.recipe-commitment'});
  const unsafeIdentifier = structuredClone(payload);
  const candidateInput = unsafeIdentifier.recipeCommitments.flatMap(({candidateInputs}) => candidateInputs).find(({type}) => type === 'candidate-file');
  candidateInput.identifier = '/host/path';
  assert.throws(() => validateDomainAuthorityPayload(unsafeIdentifier), {code: 'adoption.path'});
  const conditionalOrder = structuredClone(payload);
  conditionalOrder.localRecords.conditional.unshift({mappingId: 'z-later', path: '.internal/z.md', ignored: true, size: 1, digest: `sha256:${'b'.repeat(64)}`});
  assert.throws(() => validateDomainAuthorityPayload(conditionalOrder), {code: 'authority.conditional-order'});
}));

test('audit classification, legacy migration, and package-completion recipe minima fail closed', async () => {
  await withFixture({}, async (value) => {
    const profile = getCraftPluginProfile();
    const report = await inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config});
    const common = {profile, adoptionConfig: value.config, report, workflowId: 'audit', phase: 'pre-release', completionIntent: 'assessment-only', meaningfulTests: 'not-applicable', requiredCheckRecipeIds: [], externalCoordinationDecisions: []};
    assert.throws(() => buildDomainAuthorityPayload({...common, mode: 'complete'}), {code: 'authority.legacy-migration-required'});
    const migration = buildDomainAuthorityPayload({...common, mode: 'legacy-migration'});
    assert.equal(migration.selection.mode, 'legacy-migration');
    assert.deepEqual(migration.requiredCheckRecipeIds, []);
  });
  await withFixture({legacy: false}, async (value) => {
    const profile = getCraftPluginProfile();
    const report = await inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config});
    const common = {profile, adoptionConfig: value.config, report, workflowId: 'audit', phase: 'pre-release', mode: 'complete', externalCoordinationDecisions: []};
    assert.throws(() => buildDomainAuthorityPayload({...common, completionIntent: 'package-change-set', meaningfulTests: 'not-applicable', requiredCheckRecipeIds: []}), {code: 'authority.recipe-minimum'});
    const completion = buildDomainAuthorityPayload({...common, completionIntent: 'package-change-set', meaningfulTests: 'not-applicable', requiredCheckRecipeIds: ['composer-ci', 'composer-quality-gate']});
    assert.deepEqual(completion.requiredCheckRecipeIds, ['composer-ci', 'composer-quality-gate']);
    const checkpoint = buildDomainAuthorityPayload({...common, completionIntent: 'checkpoint', meaningfulTests: 'not-applicable', requiredCheckRecipeIds: ['composer-ci', 'composer-quality-gate', 'act-quality-gates']});
    assert.deepEqual(checkpoint.requiredCheckRecipeIds, ['act-quality-gates', 'composer-ci', 'composer-quality-gate']);
    assert.equal(checkpoint.recipeCommitments[0].candidateInputs[0].type, 'candidate-file');
  });
  await withFixture({preRelease: false, legacy: false}, async (value) => {
    const report = await inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config});
    assert.throws(() => buildDomainAuthorityPayload({profile: getCraftPluginProfile(), adoptionConfig: value.config, report, workflowId: 'audit', phase: 'pre-release', mode: 'complete', completionIntent: 'assessment-only', meaningfulTests: 'not-applicable', requiredCheckRecipeIds: [], externalCoordinationDecisions: []}), {code: 'authority.phase-classification'});
  });
});

test('report facts cannot be substituted while retaining the genuine adoption digest', async () => withFixture({}, async (value) => {
  const profile = getCraftPluginProfile();
  const report = await inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config});
  const common = {profile, adoptionConfig: value.config, workflowId: 'audit', phase: 'pre-release', mode: 'legacy-migration', completionIntent: 'assessment-only', meaningfulTests: 'not-applicable', requiredCheckRecipeIds: [], externalCoordinationDecisions: []};
  const pathSwap = structuredClone(report);
  pathSwap.records.canonical[0].path = '.internal/other-legacy.md';
  assert.throws(() => buildDomainAuthorityPayload({...common, report: pathSwap}), {code: 'report.record-mapping-mismatch'});
  const sharedSwap = structuredClone(report);
  sharedSwap.sharedDependencies[0].composerPackage = 'other-vendor/other-base';
  assert.throws(() => buildDomainAuthorityPayload({...common, report: sharedSwap}), {code: 'report.shared-mapping-mismatch'});
  const conditionalSwap = structuredClone(report);
  conditionalSwap.records.conditional[0].mappingId = 'unknown-evidence';
  assert.throws(() => buildDomainAuthorityPayload({...common, report: conditionalSwap}), {code: 'report.conditional-mapping-mismatch'});
}));

test('external coordination is explicit and unresolved coordination cannot authorize completion', async () => withFixture({legacy: false}, async (value) => {
  const profile = getCraftPluginProfile();
  const report = await inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config});
  const common = {profile, adoptionConfig: value.config, report, workflowId: 'documentation', phase: 'not-applicable', mode: 'review-only', meaningfulTests: 'not-applicable', requiredCheckRecipeIds: []};
  assert.throws(() => buildDomainAuthorityPayload({...common, completionIntent: 'assessment-only'}), {code: 'authority.external-decisions'});
  const unresolved = buildDomainAuthorityPayload({...common, completionIntent: 'assessment-only', externalCoordinationDecisions: [{id: 'suite-documentation-status', status: 'unresolved', evidenceDigest: null}]});
  assert.equal(unresolved.externalCoordination[0].status, 'unresolved');
  assert.throws(() => buildDomainAuthorityPayload({...common, completionIntent: 'package-change-set', requiredCheckRecipeIds: ['composer-ci', 'composer-quality-gate'], externalCoordinationDecisions: [{id: 'suite-documentation-status', status: 'unresolved', evidenceDigest: null}]}), {code: 'authority.external-unresolved'});
  const resolved = buildDomainAuthorityPayload({...common, completionIntent: 'assessment-only', externalCoordinationDecisions: [{id: 'suite-documentation-status', status: 'resolved', evidenceDigest: `sha256:${'a'.repeat(64)}`}]});
  assert.match(resolved.externalCoordination[0].selectorDigest, /^sha256:/u);
}));

test('result-time commitment verification rejects Composer definitions, referenced quality inputs, and Act changes', async () => {
  for (const mutation of ['composer', 'quality-input', 'act']) {
    await withFixture({legacy: false}, async (value) => {
      const report = await inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config});
      const checkpoint = mutation === 'act';
      const authorityPayload = buildDomainAuthorityPayload({
        profile: getCraftPluginProfile(),
        adoptionConfig: value.config,
        report,
        workflowId: 'audit',
        phase: 'pre-release',
        mode: 'complete',
        completionIntent: checkpoint ? 'checkpoint' : 'package-change-set',
        meaningfulTests: 'not-applicable',
        requiredCheckRecipeIds: checkpoint ? ['composer-ci', 'composer-quality-gate', 'act-quality-gates'] : ['composer-ci', 'composer-quality-gate'],
        externalCoordinationDecisions: [],
      });
      assert.equal((await verifyResultCandidateCommitments({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config, authorityPayload})).valid, true);
      if (mutation === 'composer') {
        const composer = JSON.parse(await readFile(join(value.target, 'composer.json'), 'utf8'));
        composer.scripts.ci = 'different-check';
        await writeFile(join(value.target, 'composer.json'), stableStringify(composer));
      } else if (mutation === 'quality-input') await writeFile(join(value.target, 'scripts/quality-gate.mjs'), 'process.exit(1);\n');
      else await writeFile(join(value.target, 'scripts/act-quality-gates'), '#!/bin/sh\nexit 1\n');
      await assert.rejects(verifyResultCandidateCommitments({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config, authorityPayload}), {code: 'commitment.candidate-changed'});
    });
  }
});

test('tracked and ignored target source bytes are unchanged by inspection', async () => withFixture({}, async (value) => {
  const paths = ['composer.json', 'README.md', 'src/Plugin.php', '.internal/audit.md', '.internal/todo.md'];
  const before = await Promise.all(paths.map((path) => readFile(join(value.target, path))));
  await inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: value.pluginTarget, adoptionConfig: value.config});
  const after = await Promise.all(paths.map((path) => readFile(join(value.target, path))));
  assert.deepEqual(after, before);
}));

test('default public graph has no filesystem, command, or network capability and inspector has no network imports', async () => {
  const index = await readFile(join(packageRoot, 'src/index.mjs'), 'utf8');
  const contracts = await readFile(join(packageRoot, 'src/contracts.mjs'), 'utf8');
  const inspection = await readFile(join(packageRoot, 'src/inspection.mjs'), 'utf8');
  for (const forbidden of ['node:fs', 'node:child_process', 'node:http', 'node:https', 'node:net', 'node:dgram']) {
    assert.equal(`${index}\n${contracts}`.includes(forbidden), false, forbidden);
  }
  for (const forbidden of ['node:http', 'node:https', 'node:net', 'node:dgram']) assert.equal(inspection.includes(forbidden), false, forbidden);
  assert.equal(index.includes('./inspection.mjs'), false);
  assert.match(contracts, /@proof-carrying-workflows\/orchestrator\/contracts/u);
  const pureDependencySources = await Promise.all([
    ...['index.mjs', 'evaluate.mjs', 'paths.mjs', 'stable-json.mjs', 'validation.mjs'].map((name) => readFile(resolve(packageRoot, '../../../core/kernel/src', name), 'utf8')),
    ...['contracts.mjs', 'constants.mjs', 'digests.mjs', 'errors.mjs'].map((name) => readFile(resolve(packageRoot, '../../../runtime/orchestrator/src', name), 'utf8')),
  ]);
  for (const forbidden of ['node:fs', 'node:child_process', 'node:http', 'node:https', 'node:net', 'node:dgram', 'git-adapter']) {
    assert.equal(pureDependencySources.join('\n').includes(forbidden), false, forbidden);
  }
});
