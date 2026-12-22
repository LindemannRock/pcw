/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, mkdir, readFile, realpath, rm, symlink, unlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';
import {
  buildDomainAuthorityPayload,
  computeAdoptionConfigDigest,
  computeDomainAuthorityDigest,
  getCraftPluginProfile,
} from '@proof-carrying-workflows/craft-plugin-profile';
import {inspectCraftPluginTarget} from '@proof-carrying-workflows/craft-plugin-profile/inspection';
import {
  buildSuiteCheckpoint,
  evaluateExpectationSet,
} from '@proof-carrying-workflows/suite-store';
import {createStoreManifest} from '@proof-carrying-workflows/suite-store/contracts';
import {
  buildCraftDomainClaim,
  buildCraftSuiteProposal,
  buildCraftWorkflowExpectationSet,
  computeCraftDomainResultReferenceDigest,
  computeCraftSuitePolicyDigest,
  computeCraftSuiteProposalDigest,
  deriveCraftPluginTargetIdentity,
  deriveCraftPluginTargetId,
  getCraftSuitePolicy,
} from '../src/index.mjs';
import {compareCraftLifecycleRecords} from '../src/inspection.mjs';
import {digestPortable} from '../src/digests.mjs';

const execFileAsync = promisify(execFile);
const D1 = `sha256:${'1'.repeat(64)}`;
const D2 = `sha256:${'2'.repeat(64)}`;
const D3 = `sha256:${'3'.repeat(64)}`;
const SNAPSHOT = `git-tree:sha1:${'a'.repeat(40)}`;
const exampleUrl = new URL('../../profile/examples/adoption.json', import.meta.url);

async function exampleConfig() {
  return JSON.parse(await readFile(exampleUrl, 'utf8'));
}

function reportFor(config, {composerPackage = 'example-vendor/example-plugin', craftHandle = 'example-plugin', snapshot = SNAPSHOT, missingKind = null} = {}) {
  const canonicalKinds = [
    ['audit-legacy', config.records.canonical.audit.legacy, false],
    ['audit-post-release', config.records.canonical.audit.postRelease, true],
    ['audit-pre-release', config.records.canonical.audit.preRelease, true],
    ['documentation-status', config.records.canonical.documentation.status, true],
    ['documentation-source-inventory', config.records.canonical.documentation.sourceInventory, true],
    ['localization-status', config.records.canonical.localization.status, true],
    ['plan', config.records.canonical.planning.plan, true],
    ['release-checklist', config.records.canonical.release.checklist, true],
    ['todo', config.records.canonical.planning.todo, true],
  ];
  return {
    format: 'proof-carrying-workflows.craft-plugin-adoption-report',
    version: '1',
    adoptionConfigId: config.id,
    adoptionConfigDigest: computeAdoptionConfigDigest(config),
    target: {composerPackage, craftHandle},
    repository: {independent: true, initialSnapshot: snapshot},
    release: {
      classification: 'published',
      preReleaseMarkerPresent: false,
      applicableAuditRecord: config.records.canonical.audit.postRelease,
      legacyMigrationRequired: false,
    },
    records: {
      canonical: canonicalKinds.map(([kind, path, normallyExists], index) => {
        const exists = normallyExists && kind !== missingKind;
        return {kind, path, exists, ignored: exists ? true : null, size: exists ? index + 1 : null, digest: exists ? `sha256:${String(index + 1).repeat(64).slice(0, 64)}` : null};
      }),
      conditional: [],
    },
    capabilities: {
      documentation: true,
      localization: true,
      publicMetadata: true,
      composerScripts: {
        ci: {declared: true, definitionDigest: D1, composerAliasClosureDigest: D1},
        ciFull: {declared: true, definitionDigest: D2, composerAliasClosureDigest: D2},
        qualityGate: {declared: true, definitionDigest: D3, composerAliasClosureDigest: D3},
        fixCs: {declared: true, definitionDigest: D1, composerAliasClosureDigest: D1},
      },
      candidateInputs: [
        {recipeId: 'act-quality-gates', path: 'scripts/act-quality-gates', digest: D1},
        {recipeId: 'composer-ci', path: 'ecs.php', digest: D1},
        {recipeId: 'composer-ci', path: 'phpstan.neon', digest: D2},
        {recipeId: 'composer-ci-full', path: 'phpunit.xml.dist', digest: D1},
        {recipeId: 'composer-fix-cs', path: 'ecs.php', digest: D1},
        {recipeId: 'composer-quality-gate', path: 'scripts/quality-gate.mjs', digest: D1},
      ],
    },
    sharedDependencies: config.sharedPackages.map((dependency) => ({...dependency, declared: true})).sort((left, right) => left.id.localeCompare(right.id)),
  };
}

function explicitAssertion(proposal, workflowId = 'documentation', authorityDigest = D1, result = {id: 'domain-result', digest: D2}) {
  return {
    format: 'proof-carrying-workflows.craft-plugin-current-assertion',
    version: '1',
    proposalDigest: computeCraftSuiteProposalDigest(proposal),
    subject: proposal.subject,
    workflowId,
    claimId: 'current',
    state: 'current',
    authorityDigest,
    result,
    supportingRun: null,
    previousClaimDigest: null,
  };
}

function retainedClaimInputs({config, report, proposal, sharedTargets = [], workflowId = 'documentation', mode = 'review-only', completionIntent = 'package-change-set', result = {id: 'domain-result', digest: D2}}) {
  const profile = getCraftPluginProfile();
  const context = {profile, adoptionConfig: config, report, sharedTargets};
  const payload = buildDomainAuthorityPayload({
    profile,
    adoptionConfig: config,
    report,
    workflowId,
    phase: workflowId === 'audit' ? 'post-release' : 'not-applicable',
    mode,
    completionIntent,
    meaningfulTests: 'not-applicable',
    requiredCheckRecipeIds: completionIntent === 'assessment-only' ? [] : completionIntent === 'package-change-set'
      ? ['composer-ci', 'composer-quality-gate']
      : ['composer-ci', 'composer-quality-gate', 'act-quality-gates'],
    externalCoordinationDecisions: config.records.externalCoordination
      .filter((mapping) => mapping.workflowId === workflowId)
      .map(({id}) => ({id, status: completionIntent === 'assessment-only' ? 'unresolved' : 'not-applicable', evidenceDigest: null})),
  });
  const expectedDigest = computeDomainAuthorityDigest(payload);
  return {
    context,
    proposal,
    assertion: explicitAssertion(proposal, workflowId, expectedDigest, result),
    retainedAuthority: {payload, expectedDigest},
    retainedDomainResult: {record: result, expectedDigest: computeCraftDomainResultReferenceDigest(result)},
  };
}

test('the structured Craft suite policy is exact and digest-bound', () => {
  const policy = getCraftSuitePolicy();
  assert.deepEqual(policy.currentClaimAuthority, {
    minimumCompletionIntent: 'package-change-set',
    acceptedCompletionIntents: ['package-change-set', 'checkpoint'],
  });
  assert.deepEqual(policy.workflows.map(({workflowId, selectorFamilies}) => ({workflowId, selectorFamilies})), [
    {workflowId: 'audit', selectorFamilies: ['productSource']},
    {workflowId: 'documentation', selectorFamilies: ['documentation', 'productSource']},
    {workflowId: 'localization', selectorFamilies: ['localizationResources', 'productSource']},
    {workflowId: 'release', selectorFamilies: ['documentation', 'localizationResources', 'productSource', 'publicMetadata']},
  ]);
  assert.match(computeCraftSuitePolicyDigest(policy), /^sha256:[0-9a-f]{64}$/u);
});

test('target identities use structured Composer facts without delimiter collisions', async () => {
  const config = await exampleConfig();
  const profile = getCraftPluginProfile();
  const first = deriveCraftPluginTargetIdentity({profile, adoptionConfig: config, report: reportFor(config, {composerPackage: 'a-b/c', craftHandle: 'd'})});
  const second = deriveCraftPluginTargetIdentity({profile, adoptionConfig: config, report: reportFor(config, {composerPackage: 'a/b-c', craftHandle: 'd'})});
  assert.notEqual(first.targetId, second.targetId);
  assert.match(first.targetId, /^craft-plugin:[0-9a-f]{64}$/u);
  assert.equal(JSON.stringify(first).includes(tmpdir()), false);
  assert.equal(deriveCraftPluginTargetId({composerPackage: 'a-b/c', craftHandle: 'd'}), first.targetId);
  assert.throws(() => deriveCraftPluginTargetId({composerPackage: '../private', craftHandle: 'd'}), {code: 'target.identity-invalid'});
});

test('profile, configuration, and report substitution reject before proposal creation', async () => {
  const config = await exampleConfig();
  const report = reportFor(config);
  const profile = getCraftPluginProfile();
  const changedProfile = structuredClone(profile);
  changedProfile.workflows[0].displayName = 'Substituted';
  assert.throws(() => buildCraftSuiteProposal({profile: changedProfile, adoptionConfig: config, report}), {code: 'craft-profile.profile-invalid'});
  const changedConfig = structuredClone(config);
  changedConfig.id = 'other-suite';
  assert.throws(() => buildCraftSuiteProposal({profile, adoptionConfig: changedConfig, report}), {code: 'report.config-mismatch'});
  const changedReport = structuredClone(report);
  changedReport.target.composerPackage = 'other-vendor/other-plugin';
  const proposal = buildCraftSuiteProposal({profile, adoptionConfig: config, report: changedReport});
  assert.notEqual(proposal.subject.targetId, buildCraftSuiteProposal({profile, adoptionConfig: config, report}).subject.targetId);
});

test('expectations name all four canonical workflows and missing claims remain missing', async () => {
  const config = await exampleConfig();
  const profile = getCraftPluginProfile();
  const report = reportFor(config);
  const state = {
    manifest: createStoreManifest('test-suite'),
    eventCount: 0,
    ledgerHeadDigest: null,
    targetHeads: new Map(),
    claimHeads: new Map(),
    runHeads: new Map(),
    targetTransitions: new Map(),
  };
  const checkpoint = buildSuiteCheckpoint(state);
  const expectations = buildCraftWorkflowExpectationSet({profile, adoptionConfig: config, report, checkpointDigest: checkpoint.digest});
  assert.deepEqual(expectations.expectations.map(({workflowId}) => workflowId), ['audit', 'documentation', 'localization', 'release']);
  const result = evaluateExpectationSet(expectations, state);
  assert.equal(result.status, 'not-current');
  assert.deepEqual(result.counts, {current: 0, stale: 0, invalidated: 0, indeterminate: 0, missing: 4});
});

test('workflow proposals bind only applicable lifecycle records and typed self selectors', async () => {
  const config = await exampleConfig();
  const proposal = buildCraftSuiteProposal({profile: getCraftPluginProfile(), adoptionConfig: config, report: reportFor(config)});
  const byWorkflow = Object.fromEntries(proposal.workflows.map((workflow) => [workflow.workflowId, workflow]));
  assert.deepEqual(byWorkflow.audit.recordInputs.map(({id}) => id), ['craft-record:audit-post-release']);
  assert.deepEqual(byWorkflow.documentation.recordInputs.map(({id}) => id), ['craft-record:documentation-source-inventory', 'craft-record:documentation-status']);
  assert.deepEqual(byWorkflow.localization.recordInputs.map(({id}) => id), ['craft-record:localization-status']);
  assert.deepEqual(byWorkflow.release.recordInputs.map(({id}) => id), ['craft-record:release-checklist']);
  assert.deepEqual(byWorkflow.audit.dependencies[0].selectors, config.selectors.productSource.map(({type, pattern}) => ({kind: type === 'literal' ? 'path' : 'glob', value: pattern})));
  assert.equal(proposal.adapterPolicyDigest, computeCraftSuitePolicyDigest());
});

test('Base/shared edges derive only from matching typed consumer and target facts', async () => {
  const config = await exampleConfig();
  const consumerReport = reportFor(config);
  const withoutTarget = buildCraftSuiteProposal({profile: getCraftPluginProfile(), adoptionConfig: config, report: consumerReport});
  assert.deepEqual(withoutTarget.unresolvedSharedPackages, [{id: 'shared-base', composerPackage: 'example-vendor/craft-plugin-base', reason: 'target-not-supplied'}]);
  const baseReport = reportFor(config, {composerPackage: 'example-vendor/craft-plugin-base', craftHandle: 'base', snapshot: `git-tree:sha1:${'b'.repeat(40)}`});
  const withTarget = buildCraftSuiteProposal({
    profile: getCraftPluginProfile(),
    adoptionConfig: config,
    report: consumerReport,
    sharedTargets: [{adoptionConfig: config, report: baseReport}],
  });
  assert.deepEqual(withTarget.unresolvedSharedPackages, []);
  for (const workflow of withTarget.workflows) {
    assert.equal(workflow.dependencies.length, 2);
    assert.notEqual(workflow.dependencies[0].targetId, workflow.dependencies[1].targetId);
    assert.equal(Object.hasOwn(workflow.dependencies[1], 'relationship'), false);
  }
  const substituted = structuredClone(baseReport);
  substituted.sharedDependencies[0].composerPackage = 'substituted/base';
  assert.throws(() => buildCraftSuiteProposal({profile: getCraftPluginProfile(), adoptionConfig: config, report: consumerReport, sharedTargets: [{adoptionConfig: config, report: substituted}]}), {code: 'report.shared-mapping-mismatch'});
});

test('missing applicable records and unresolved shared targets cannot yield claims', async () => {
  const config = await exampleConfig();
  const report = reportFor(config, {missingKind: 'documentation-status'});
  const proposal = buildCraftSuiteProposal({profile: getCraftPluginProfile(), adoptionConfig: config, report});
  assert.deepEqual(proposal.workflows.find(({workflowId}) => workflowId === 'documentation').missingRecordInputIds, ['craft-record:documentation-status']);
  assert.throws(() => buildCraftDomainClaim(retainedClaimInputs({config, report, proposal})), {code: 'assertion.record-input-missing'});
  const complete = buildCraftSuiteProposal({profile: getCraftPluginProfile(), adoptionConfig: config, report: reportFor(config)});
  const completeReport = reportFor(config);
  assert.throws(() => buildCraftDomainClaim(retainedClaimInputs({config, report: completeReport, proposal: complete})), {code: 'assertion.shared-target-unresolved'});
});

test('technical report facts never elevate into a domain claim without an explicit cross-bound assertion', async () => {
  const config = await exampleConfig();
  config.sharedPackages = [];
  const report = reportFor(config);
  const proposal = buildCraftSuiteProposal({profile: getCraftPluginProfile(), adoptionConfig: config, report});
  const inputs = retainedClaimInputs({config, report, proposal});
  assert.throws(() => buildCraftDomainClaim({...inputs, assertion: {...inputs.assertion, state: 'validated'}}), {code: 'assertion.invalid'});
  assert.throws(() => buildCraftDomainClaim({...inputs, assertion: {...inputs.assertion, proposalDigest: D2}}), {code: 'assertion.proposal-mismatch'});
  const claim = buildCraftDomainClaim(inputs);
  assert.equal(claim.state, 'current');
  assert.equal(claim.basis.supportingRun, null);
  assert.deepEqual(claim.basis.evidence, [
    {id: 'craft-suite-proposal', digest: computeCraftSuiteProposalDigest(proposal)},
    {id: 'domain-result', digest: D2},
  ]);
});

test('assessment-only cannot issue a current suite claim while completion and checkpoint intents can', async () => {
  const config = await exampleConfig();
  config.sharedPackages = [];
  const report = reportFor(config);
  const proposal = buildCraftSuiteProposal({profile: getCraftPluginProfile(), adoptionConfig: config, report});
  assert.throws(() => buildCraftDomainClaim(retainedClaimInputs({config, report, proposal, completionIntent: 'assessment-only'})), {code: 'claim.authority-intent-insufficient'});
  assert.equal(buildCraftDomainClaim(retainedClaimInputs({config, report, proposal, completionIntent: 'package-change-set'})).state, 'current');
  assert.equal(buildCraftDomainClaim(retainedClaimInputs({config, report, proposal, completionIntent: 'checkpoint'})).state, 'current');
});

test('a self-labelled completion authority without required completion recipes cannot issue a claim', async () => {
  const config = await exampleConfig();
  config.sharedPackages = [];
  config.records.externalCoordination = [];
  const report = reportFor(config);
  const proposal = buildCraftSuiteProposal({profile: getCraftPluginProfile(), adoptionConfig: config, report});
  const inputs = retainedClaimInputs({config, report, proposal, completionIntent: 'assessment-only'});
  const payload = structuredClone(inputs.retainedAuthority.payload);
  payload.selection.completionIntent = 'package-change-set';
  const expectedDigest = computeDomainAuthorityDigest(payload);
  assert.throws(() => buildCraftDomainClaim({
    ...inputs,
    assertion: {...inputs.assertion, authorityDigest: expectedDigest},
    retainedAuthority: {payload, expectedDigest},
  }), {code: 'authority.recipe-minimum'});
});

test('a fully self-consistent forged proposal and assertion cannot replace retained Craft inputs', async () => {
  const config = await exampleConfig();
  config.sharedPackages = [];
  const reportA = reportFor(config);
  const proposalA = buildCraftSuiteProposal({profile: getCraftPluginProfile(), adoptionConfig: config, report: reportA});
  const retainedA = retainedClaimInputs({config, report: reportA, proposal: proposalA});
  const reportB = reportFor(config, {composerPackage: 'other-vendor/other-plugin', craftHandle: 'other-plugin', snapshot: `git-tree:sha1:${'d'.repeat(40)}`});
  const proposalB = buildCraftSuiteProposal({profile: getCraftPluginProfile(), adoptionConfig: config, report: reportB});
  const forgedB = retainedClaimInputs({config, report: reportB, proposal: proposalB, result: {id: 'domain-result', digest: D3}});
  assert.throws(() => buildCraftDomainClaim({...forgedB, context: retainedA.context}), {code: 'claim.proposal-context-mismatch'});
});

test('asserted Authority B cannot replace separately retained Authority A', async () => {
  const config = await exampleConfig();
  config.sharedPackages = [];
  const report = reportFor(config);
  const proposal = buildCraftSuiteProposal({profile: getCraftPluginProfile(), adoptionConfig: config, report});
  const retainedA = retainedClaimInputs({config, report, proposal, mode: 'review-only'});
  const authorityB = retainedClaimInputs({config, report, proposal, mode: 'authorized-update'});
  assert.throws(() => buildCraftDomainClaim({...retainedA, assertion: authorityB.assertion}), {code: 'claim.assertion-authority-mismatch'});
});

test('asserted Result B cannot replace separately retained Result A', async () => {
  const config = await exampleConfig();
  config.sharedPackages = [];
  const report = reportFor(config);
  const proposal = buildCraftSuiteProposal({profile: getCraftPluginProfile(), adoptionConfig: config, report});
  const retainedA = retainedClaimInputs({config, report, proposal});
  assert.throws(() => buildCraftDomainClaim({...retainedA, assertion: {...retainedA.assertion, result: {id: 'domain-result', digest: D3}}}), {code: 'claim.assertion-result-mismatch'});
});

test('the retained result anchor binds the result ID as well as its inner digest', async () => {
  const config = await exampleConfig();
  config.sharedPackages = [];
  const report = reportFor(config);
  const proposal = buildCraftSuiteProposal({profile: getCraftPluginProfile(), adoptionConfig: config, report});
  const retainedA = retainedClaimInputs({config, report, proposal});
  const resultB = {id: 'other-result', digest: retainedA.retainedDomainResult.record.digest};
  assert.throws(() => buildCraftDomainClaim({
    ...retainedA,
    assertion: {...retainedA.assertion, result: resultB},
    retainedDomainResult: {record: resultB, expectedDigest: retainedA.retainedDomainResult.expectedDigest},
  }), {code: 'claim.result-anchor-mismatch'});
});

test('domain-result reference anchors use a fixed domain-separated envelope', () => {
  const reference = {id: 'domain-result', digest: D2};
  const anchored = computeCraftDomainResultReferenceDigest(reference);
  assert.equal(anchored, computeCraftDomainResultReferenceDigest(structuredClone(reference)));
  assert.notEqual(anchored, digestPortable(reference));
  assert.notEqual(anchored, digestPortable({
    format: 'proof-carrying-workflows.other-domain-result-reference',
    version: '1',
    ...reference,
  }));
});

test('self-consistent config, report, and shared-target substitutions reject against retained context', async () => {
  const profile = getCraftPluginProfile();
  const configA = await exampleConfig();
  const reportA = reportFor(configA);
  const baseA = reportFor(configA, {composerPackage: 'example-vendor/craft-plugin-base', craftHandle: 'base', snapshot: `git-tree:sha1:${'b'.repeat(40)}`});
  const proposalA = buildCraftSuiteProposal({profile, adoptionConfig: configA, report: reportA, sharedTargets: [{adoptionConfig: configA, report: baseA}]});
  const retainedA = retainedClaimInputs({config: configA, report: reportA, proposal: proposalA, sharedTargets: [{adoptionConfig: configA, report: baseA}]});

  const configB = structuredClone(configA);
  configB.id = 'alternate-suite';
  const configReportB = reportFor(configB);
  const configBaseB = reportFor(configB, {composerPackage: 'example-vendor/craft-plugin-base', craftHandle: 'base', snapshot: baseA.repository.initialSnapshot});
  const configProposalB = buildCraftSuiteProposal({profile, adoptionConfig: configB, report: configReportB, sharedTargets: [{adoptionConfig: configB, report: configBaseB}]});
  const configInputsB = retainedClaimInputs({config: configB, report: configReportB, proposal: configProposalB, sharedTargets: [{adoptionConfig: configB, report: configBaseB}]});

  const reportB = reportFor(configA, {composerPackage: 'other-vendor/other-plugin', craftHandle: 'other-plugin'});
  const reportProposalB = buildCraftSuiteProposal({profile, adoptionConfig: configA, report: reportB, sharedTargets: [{adoptionConfig: configA, report: baseA}]});
  const reportInputsB = retainedClaimInputs({config: configA, report: reportB, proposal: reportProposalB, sharedTargets: [{adoptionConfig: configA, report: baseA}]});

  const baseB = reportFor(configA, {composerPackage: 'example-vendor/craft-plugin-base', craftHandle: 'base', snapshot: `git-tree:sha1:${'c'.repeat(40)}`});
  const sharedProposalB = buildCraftSuiteProposal({profile, adoptionConfig: configA, report: reportA, sharedTargets: [{adoptionConfig: configA, report: baseB}]});
  const sharedInputsB = retainedClaimInputs({config: configA, report: reportA, proposal: sharedProposalB, sharedTargets: [{adoptionConfig: configA, report: baseB}]});

  for (const alternate of [configInputsB, reportInputsB, sharedInputsB]) {
    assert.throws(() => buildCraftDomainClaim({...alternate, context: retainedA.context}), {code: 'claim.proposal-context-mismatch'});
  }
});

test('proposal ordering is deterministic across shared target input order', async () => {
  const config = await exampleConfig();
  config.sharedPackages.push({id: 'shared-tools', composerPackage: 'example-vendor/craft-tools', relationship: 'optional', editBoundary: 'separate-target-and-authority'});
  const consumer = reportFor(config);
  const base = reportFor(config, {composerPackage: 'example-vendor/craft-plugin-base', craftHandle: 'base', snapshot: `git-tree:sha1:${'b'.repeat(40)}`});
  const tools = reportFor(config, {composerPackage: 'example-vendor/craft-tools', craftHandle: 'tools', snapshot: `git-tree:sha1:${'c'.repeat(40)}`});
  const shared = [{adoptionConfig: config, report: base}, {adoptionConfig: config, report: tools}];
  const first = buildCraftSuiteProposal({profile: getCraftPluginProfile(), adoptionConfig: config, report: consumer, sharedTargets: shared});
  const second = buildCraftSuiteProposal({profile: getCraftPluginProfile(), adoptionConfig: config, report: consumer, sharedTargets: [...shared].reverse()});
  assert.deepEqual(first, second);
});

async function git(root, args) {
  return execFileAsync('git', args, {
    cwd: root,
    env: {...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', LANG: 'C', LC_ALL: 'C'},
  });
}

async function createLiveFixture(config) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-craft-suite.')));
  const target = join(root, 'plugin');
  await mkdir(join(target, '.internal', 'audit'), {recursive: true});
  await mkdir(join(target, '.internal', 'docs'), {recursive: true});
  for (const path of [
    config.records.canonical.audit.postRelease,
    config.records.canonical.audit.preRelease,
    config.records.canonical.documentation.status,
    config.records.canonical.documentation.sourceInventory,
    config.records.canonical.localization.status,
    config.records.canonical.release.checklist,
    config.records.canonical.planning.todo,
    config.records.canonical.planning.plan,
  ]) {
    await mkdir(join(target, ...path.split('/').slice(0, -1)), {recursive: true});
    await writeFile(join(target, path), `${path}\n`);
  }
  await writeFile(join(target, '.gitignore'), '.internal/\n');
  await writeFile(join(target, 'README.md'), '# Fixture\n');
  await writeFile(join(target, 'composer.json'), JSON.stringify({name: 'example-vendor/example-plugin', type: 'craft-plugin', extra: {handle: 'example-plugin'}}));
  await git(target, ['init', '-q']);
  await git(target, ['add', '.']);
  await git(target, ['-c', 'user.name=PCW', '-c', 'user.email=pcw@example.invalid', 'commit', '-qm', 'fixture']);
  return {root, target, pluginTarget: 'plugin'};
}

test('live comparison is relocation-independent and detects ignored record drift and absence', async () => {
  const config = await exampleConfig();
  config.sharedPackages = [];
  const first = await createLiveFixture(config);
  const second = await createLiveFixture(config);
  try {
    const reportA = await inspectCraftPluginTarget({workspaceRoot: first.root, pluginTarget: first.pluginTarget, adoptionConfig: config});
    const reportB = await inspectCraftPluginTarget({workspaceRoot: second.root, pluginTarget: second.pluginTarget, adoptionConfig: config});
    assert.deepEqual(reportA, reportB);
    const unchanged = await compareCraftLifecycleRecords({workspaceRoot: second.root, pluginTarget: second.pluginTarget, adoptionConfig: config, checkpointReport: reportA});
    assert.equal(unchanged.status, 'unchanged');
    assert.equal(JSON.stringify(unchanged).includes(first.root), false);
    await writeFile(join(second.target, '.gitignore'), '');
    const trackingChanged = await compareCraftLifecycleRecords({workspaceRoot: second.root, pluginTarget: second.pluginTarget, adoptionConfig: config, checkpointReport: reportA});
    assert.equal(trackingChanged.results.find(({id}) => id === 'craft-record:documentation-status').status, 'changed');
    await writeFile(join(second.target, '.gitignore'), '.internal/\n');
    await writeFile(join(second.target, config.records.canonical.documentation.status), 'changed\n');
    const changed = await compareCraftLifecycleRecords({workspaceRoot: second.root, pluginTarget: second.pluginTarget, adoptionConfig: config, checkpointReport: reportA});
    assert.equal(changed.results.find(({id}) => id === 'craft-record:documentation-status').status, 'changed');
    await unlink(join(second.target, config.records.canonical.localization.status));
    const missing = await compareCraftLifecycleRecords({workspaceRoot: second.root, pluginTarget: second.pluginTarget, adoptionConfig: config, checkpointReport: reportA});
    assert.equal(missing.results.find(({id}) => id === 'craft-record:localization-status').status, 'missing');
  } finally {
    await rm(first.root, {recursive: true, force: true});
    await rm(second.root, {recursive: true, force: true});
  }
});

test('live comparison fails closed on lifecycle-record symlinks', async () => {
  const config = await exampleConfig();
  config.sharedPackages = [];
  const fixture = await createLiveFixture(config);
  try {
    const report = await inspectCraftPluginTarget({workspaceRoot: fixture.root, pluginTarget: fixture.pluginTarget, adoptionConfig: config});
    const path = join(fixture.target, config.records.canonical.documentation.status);
    await unlink(path);
    await symlink('/dev/null', path);
    await assert.rejects(compareCraftLifecycleRecords({workspaceRoot: fixture.root, pluginTarget: fixture.pluginTarget, adoptionConfig: config, checkpointReport: report}), {code: 'comparison.inspection-failed'});
  } finally {
    await rm(fixture.root, {recursive: true, force: true});
  }
});

test('inspection failures redact causes, private paths, diagnostics, and stacks', async () => {
  const config = await exampleConfig();
  config.sharedPackages = [];
  const report = reportFor(config);
  const sentinel = 'PRIVATE-SENTINEL-do-not-disclose';
  const workspaceRoot = join('/private/tmp', sentinel);
  const pluginTarget = `${sentinel}-plugin`;
  let thrown;
  try {
    await compareCraftLifecycleRecords({workspaceRoot, pluginTarget, adoptionConfig: config, checkpointReport: report});
  } catch (error) {
    thrown = error;
  }
  assert.ok(thrown);
  assert.equal(thrown.code, 'comparison.inspection-failed');
  assert.equal(Object.hasOwn(thrown, 'cause'), false);
  assert.equal(thrown.cause, undefined);
  const surfaces = [String(thrown), thrown.message, thrown.stack, JSON.stringify(thrown)];
  for (const surface of surfaces) {
    assert.equal(surface.includes(sentinel), false);
    assert.equal(surface.includes(workspaceRoot), false);
    assert.equal(surface.includes(pluginTarget), false);
  }
});
