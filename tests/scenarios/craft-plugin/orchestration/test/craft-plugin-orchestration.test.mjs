/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {lstat, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rm, symlink, unlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {
  buildDomainAuthorityPayload,
  computeDomainAuthorityDigest,
  getCraftPluginProfile,
} from '@proof-carrying-workflows/craft-plugin-profile';
import {inspectCraftPluginTarget} from '@proof-carrying-workflows/craft-plugin-profile/inspection';
import {runCraftPluginAssessmentPilot} from '../src/run.mjs';
import {createAssessmentHandoff, validateAssessmentHandoff, validateAssessmentValidationReport} from '../src/contracts.mjs';
import {captureExactTargetState} from '../src/target-state.mjs';

const execFileAsync = promisify(execFile);
const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const adoptionPath = join(packageRoot, 'live/suite-adoption.json');

async function git(cwd, args) {
  return execFileAsync('git', args, {cwd, encoding: 'utf8'});
}

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-craft-composition-test.')));
  const target = join(root, 'plugin');
  await mkdir(join(target, 'src'), {recursive: true});
  await mkdir(join(target, '.internal'), {recursive: true});
  await git(root, ['init', '--quiet', target]);
  await git(target, ['config', 'user.email', 'pcw@example.invalid']);
  await git(target, ['config', 'user.name', 'PCW Test']);
  await writeFile(join(target, '.gitignore'), '.internal/\n');
  await writeFile(join(target, 'README.md'), '# Example plugin\n');
  await writeFile(join(target, 'composer.json'), stableStringify({name: 'example-vendor/example-plugin', type: 'craft-plugin', require: {}, extra: {handle: 'example-plugin'}}));
  await writeFile(join(target, 'src/Plugin.php'), '<?php\n');
  await writeFile(join(target, '.internal/release-checklist.md'), 'local release record\n');
  await git(target, ['add', '.gitignore', 'README.md', 'composer.json', 'src/Plugin.php']);
  await git(target, ['commit', '--quiet', '-m', 'fixture']);
  return {root, target, config: JSON.parse(await readFile(adoptionPath, 'utf8'))};
}

async function temporaryAssessmentEntries(parent) {
  return (await readdir(parent)).filter((name) => name.startsWith('pcw-craft-assessment.')).sort();
}

async function withFixture(callback) {
  const value = await fixture();
  try { return await callback(value); } finally { await rm(value.root, {recursive: true, force: true}); }
}

async function createSymlinkOrSkip(t, target, path) {
  try {
    await symlink(target, path);
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOSYS', 'UNKNOWN'].includes(error.code)) {
      t.skip(`symlink creation unavailable: ${error.code}`);
      return false;
    }
    throw error;
  }
  return true;
}

function options(value) {
  return {workspaceRoot: value.root, pluginTarget: 'plugin', adoptionConfig: value.config, authorityId: 'assessment-authority', implementer: 'implementer-session', validator: 'validator-session', temporaryParent: value.root};
}

async function authorityContext(value, adoptionConfig = value.config) {
  const profile = getCraftPluginProfile();
  const report = await inspectCraftPluginTarget({workspaceRoot: value.root, pluginTarget: 'plugin', adoptionConfig});
  const authorityPayload = buildDomainAuthorityPayload({profile, adoptionConfig, report, workflowId: 'audit', phase: 'post-release', mode: 'complete', completionIntent: 'assessment-only', meaningfulTests: 'not-applicable', requiredCheckRecipeIds: [], externalCoordinationDecisions: []});
  const targetState = await captureExactTargetState({workspaceRoot: value.root, pluginTarget: 'plugin'});
  return {profile, adoptionConfig, report, authorityPayload, targetState};
}

test('assessment-only composition reaches technical validation without claiming domain work', async () => withFixture(async (value) => {
  const beforeBytes = await readFile(join(value.target, '.internal/release-checklist.md'));
  const beforeTemporary = await temporaryAssessmentEntries(value.root);
  const result = await runCraftPluginAssessmentPilot(options(value));
  assert.equal(result.run.state, 'validated');
  assert.equal(result.run.decision, 'valid');
  assert.equal(result.run.eventCount, 4);
  assert.equal(result.target.unchanged, true);
  assert.equal(result.observations.releaseClassification, 'published');
  assert.equal(result.observations.applicableAuditRecord.exists, false);
  assert.equal(result.observations.releaseChecklistRecord.exists, true);
  assert.equal(result.observations.releaseChecklistRecord.ignored, true);
  assert.deepEqual(result.observations.composerQualityScriptsDeclared, {ci: false, ciFull: false, qualityGate: false});
  assert.deepEqual(result.claims, {checkEvidenceProduced: false, checksExecuted: false, domainApprovalGranted: false, domainAuditCompleted: false, sourceScanPerformed: false});
  assert.deepEqual(result.limitations, {actorIdentityAuthenticated: false, auditCompleted: false, checksExecuted: false, evidenceProduced: false, runnerProvenanceAuthenticated: false, storeHeadExternallyAnchored: false});
  assert.deepEqual(await readFile(join(value.target, '.internal/release-checklist.md')), beforeBytes);
  assert.deepEqual(await temporaryAssessmentEntries(value.root), beforeTemporary);
}));

test('offline verification succeeds after a disposable target is removed', async () => withFixture(async (value) => {
  const result = await runCraftPluginAssessmentPilot(options(value), {beforeOffline: async () => rm(value.target, {recursive: true, force: true})});
  assert.equal(result.run.valid, true);
  assert.equal(result.cleanup.temporaryResourcesCleaned, true);
}));

test('target mutation rejects, interrupts the active run, and cleans temporary resources', async () => withFixture(async (value) => {
  const beforeTemporary = await temporaryAssessmentEntries(value.root);
  await assert.rejects(runCraftPluginAssessmentPilot(options(value), {
    afterState: async (state) => {
      if (state === 'in-progress') await writeFile(join(value.target, 'src/Plugin.php'), '<?php // changed\n');
    },
  }), {code: 'craft-assessment.target-changed'});
  assert.deepEqual(await temporaryAssessmentEntries(value.root), beforeTemporary);
}));

test('target preservation inventories an in-target package-manager link without dereferencing it', async (t) => withFixture(async (value) => {
  const packageBin = join(value.target, 'node_modules/example/bin');
  const binaryDirectory = join(value.target, 'node_modules/.bin');
  await mkdir(packageBin, {recursive: true});
  await mkdir(binaryDirectory, {recursive: true});
  const referent = join(packageBin, 'example.js');
  const link = join(binaryDirectory, 'example');
  await writeFile(referent, 'console.log("referent");\n');
  if (!await createSymlinkOrSkip(t, '../example/bin/example.js', link)) return;

  const beforeLink = await lstat(link, {bigint: true});
  const beforePayload = await readlink(link, {encoding: 'buffer'});
  const first = await captureExactTargetState({workspaceRoot: value.root, pluginTarget: 'plugin'});
  const second = await captureExactTargetState({workspaceRoot: value.root, pluginTarget: 'plugin'});
  const linkRecord = first.record.files.find(({path}) => path === 'node_modules/.bin/example');
  const referentRecord = first.record.files.find(({path}) => path === 'node_modules/example/bin/example.js');

  assert.equal(first.digest, second.digest);
  assert.equal(linkRecord.kind, 'link');
  assert.equal(linkRecord.linkPayloadByteCount, beforePayload.length);
  assert.match(linkRecord.linkPayloadDigest, /^sha256:[0-9a-f]{64}$/u);
  assert.equal(linkRecord.mode, Number(beforeLink.mode));
  assert.equal(linkRecord.size, beforeLink.size.toString());
  assert.equal(linkRecord.modifiedNanoseconds, beforeLink.mtimeNs.toString());
  assert.equal(referentRecord.kind, 'file');
  assert.equal(stableStringify(linkRecord).includes('../example/bin/example.js'), false);
  assert.deepEqual(await readlink(link, {encoding: 'buffer'}), beforePayload);
}));

test('external and broken links are preserved uniformly without reading referent bytes or exposing paths', async (t) => withFixture(async (value) => {
  const external = join(value.root, 'external-secret.txt');
  const externalBytes = Buffer.from('unique external referent contents that must not be hashed\n');
  const link = join(value.target, 'external-link');
  await writeFile(external, externalBytes);
  if (!await createSymlinkOrSkip(t, external, link)) return;

  const live = await captureExactTargetState({workspaceRoot: value.root, pluginTarget: 'plugin'});
  const liveRecord = live.record.files.find(({path}) => path === 'external-link');
  await unlink(external);
  const broken = await captureExactTargetState({workspaceRoot: value.root, pluginTarget: 'plugin'});
  const brokenRecord = broken.record.files.find(({path}) => path === 'external-link');
  const portableRecord = stableStringify(live.record);

  assert.equal(live.digest, broken.digest);
  assert.deepEqual(liveRecord, brokenRecord);
  assert.equal(liveRecord.kind, 'link');
  assert.notEqual(liveRecord.linkPayloadDigest, `sha256:${createHash('sha256').update(externalBytes).digest('hex')}`);
  assert.equal(portableRecord.includes(external), false);
  assert.equal(portableRecord.includes(externalBytes.toString('utf8').trim()), false);
}));

test('a broken relative link is accepted and changing its raw target changes preservation', async (t) => withFixture(async (value) => {
  const link = join(value.target, 'broken-link');
  if (!await createSymlinkOrSkip(t, 'missing-first', link)) return;
  const first = await captureExactTargetState({workspaceRoot: value.root, pluginTarget: 'plugin'});
  await unlink(link);
  if (!await createSymlinkOrSkip(t, 'missing-second', link)) return;
  const second = await captureExactTargetState({workspaceRoot: value.root, pluginTarget: 'plugin'});
  assert.notEqual(first.digest, second.digest);
  assert.notEqual(
    first.record.files.find(({path}) => path === 'broken-link').linkPayloadDigest,
    second.record.files.find(({path}) => path === 'broken-link').linkPayloadDigest,
  );
}));

test('portable pilot output accepts an external link without exposing its target', async (t) => withFixture(async (value) => {
  const external = join(value.root, 'outside-pilot-target.txt');
  const ignoredDirectory = join(value.target, '.internal/cache');
  const link = join(ignoredDirectory, 'external-link');
  await mkdir(ignoredDirectory, {recursive: true});
  await writeFile(external, 'outside pilot contents\n');
  if (!await createSymlinkOrSkip(t, external, link)) return;
  const beforePayload = await readlink(link, {encoding: 'buffer'});
  const result = await runCraftPluginAssessmentPilot(options(value));
  const portable = stableStringify(result);
  assert.equal(result.target.unchanged, true);
  assert.equal(portable.includes(external), false);
  assert.equal(portable.includes(value.root), false);
  assert.deepEqual(await readlink(link, {encoding: 'buffer'}), beforePayload);
}));

test('selected lifecycle-record links remain rejected with redacted errors and complete cleanup', async (t) => withFixture(async (value) => {
  const external = join(value.root, 'external-record-target.md');
  const selectedDirectory = join(value.target, '.internal/audit/evidence');
  const link = join(selectedDirectory, 'external.md');
  await mkdir(selectedDirectory, {recursive: true});
  await writeFile(external, '# external record\n');
  if (!await createSymlinkOrSkip(t, external, link)) return;
  const beforeTemporary = await temporaryAssessmentEntries(value.root);
  const beforePayload = await readlink(link, {encoding: 'buffer'});

  let failure;
  try {
    await runCraftPluginAssessmentPilot(options(value));
  } catch (error) {
    failure = error;
  }
  assert.equal(failure?.code, 'craft-assessment.failed');
  assert.equal(failure?.message.includes(external), false);
  assert.equal(failure?.message.includes('external-record-target.md'), false);
  assert.deepEqual(await temporaryAssessmentEntries(value.root), beforeTemporary);
  assert.deepEqual(await readlink(link, {encoding: 'buffer'}), beforePayload);
}));

test('interruption at each nonterminal lifecycle stage cleans the temporary store', async () => {
  for (const interruptedState of ['externally-authorized', 'in-progress', 'awaiting-validation']) {
    await withFixture(async (value) => {
      const beforeTemporary = await temporaryAssessmentEntries(value.root);
      const controller = new AbortController();
      await assert.rejects(runCraftPluginAssessmentPilot({...options(value), signal: controller.signal}, {
        afterState: async (state) => { if (state === interruptedState) controller.abort(); },
      }), {code: 'craft-assessment.interrupted'});
      assert.deepEqual(await temporaryAssessmentEntries(value.root), beforeTemporary);
    });
  }
});

test('validator rejects phase, observation, and preservation substitutions in a structurally valid handoff', async () => {
  const mutations = [
    (handoff) => { handoff.selection.phase = 'pre-release'; return handoff; },
    (handoff) => { handoff.observations.applicableAuditRecord = {path: '.internal/audit/post-release.md', exists: true, ignored: true, size: 1, digest: `sha256:${'a'.repeat(64)}`}; return handoff; },
    (handoff) => { handoff.observations.composerQualityScriptsDeclared.ci = true; return handoff; },
    (handoff) => { const unrelated = `sha256:${'b'.repeat(64)}`; handoff.targetPreservation = {beforeDigest: unrelated, implementerDigest: unrelated, unchanged: true}; return handoff; },
  ];
  for (const mutate of mutations) {
    await withFixture(async (value) => {
      const beforeTemporary = await temporaryAssessmentEntries(value.root);
      await assert.rejects(runCraftPluginAssessmentPilot(options(value), {transformHandoff: mutate}), {code: 'craft-assessment.validation-mismatch'});
      assert.deepEqual(await temporaryAssessmentEntries(value.root), beforeTemporary);
    });
  }
});

test('handoff construction rejects cross-object config, report mapping, and rehashed authority substitutions', async () => withFixture(async (value) => {
  const first = await authorityContext(value);
  const secondConfig = structuredClone(value.config);
  secondConfig.id = 'other-suite-config';
  const second = await authorityContext(value, secondConfig);
  await assert.rejects(async () => createAssessmentHandoff({
    ...second,
    authorityPayload: first.authorityPayload,
    targetStateBeforeDigest: second.targetState.digest,
    implementerTargetStateDigest: second.targetState.digest,
  }), {code: 'craft-assessment.authority-mismatch'});

  const mappingSubstitution = structuredClone(first.report);
  mappingSubstitution.records.canonical[1].path = '.internal/audit/substituted.md';
  assert.throws(() => createAssessmentHandoff({
    ...first,
    report: mappingSubstitution,
    targetStateBeforeDigest: first.targetState.digest,
    implementerTargetStateDigest: first.targetState.digest,
  }), {code: 'report.record-mapping-mismatch'});

  const authoritySubstitution = structuredClone(first.authorityPayload);
  authoritySubstitution.localRecords.canonical[7].digest = `sha256:${'c'.repeat(64)}`;
  assert.notEqual(computeDomainAuthorityDigest(authoritySubstitution), computeDomainAuthorityDigest(first.authorityPayload));
  assert.throws(() => createAssessmentHandoff({
    ...first,
    authorityPayload: authoritySubstitution,
    targetStateBeforeDigest: first.targetState.digest,
    implementerTargetStateDigest: first.targetState.digest,
  }), {code: 'craft-assessment.authority-mismatch'});
}));

test('same semantic run has stable cross-layer digests but a distinct authority changes them', async () => withFixture(async (value) => {
  const first = await runCraftPluginAssessmentPilot(options(value));
  const second = await runCraftPluginAssessmentPilot(options(value));
  assert.equal(first.bindings.profileDigest, second.bindings.profileDigest);
  assert.equal(first.bindings.adoptionConfigDigest, second.bindings.adoptionConfigDigest);
  assert.equal(first.bindings.adoptionReportDigest, second.bindings.adoptionReportDigest);
  assert.equal(first.resultDigest, second.resultDigest);
  const changed = await runCraftPluginAssessmentPilot({...options(value), authorityId: 'other-authority'});
  assert.notEqual(first.run.runId, changed.run.runId);
  assert.equal(first.bindings.domainAuthorityDigest, changed.bindings.domainAuthorityDigest);
}));

test('changed adoption config and snapshot change bound digests', async () => withFixture(async (value) => {
  const first = await runCraftPluginAssessmentPilot(options(value));
  const changedConfig = structuredClone(value.config);
  changedConfig.id = 'changed-suite-config';
  const second = await runCraftPluginAssessmentPilot({...options(value), adoptionConfig: changedConfig, authorityId: 'changed-config-authority'});
  assert.notEqual(first.bindings.adoptionConfigDigest, second.bindings.adoptionConfigDigest);
  assert.notEqual(first.bindings.domainAuthorityDigest, second.bindings.domainAuthorityDigest);
  await writeFile(join(value.target, 'src/Plugin.php'), '<?php // result change\n');
  const third = await runCraftPluginAssessmentPilot({...options(value), authorityId: 'changed-snapshot-authority'});
  assert.notEqual(first.bindings.baselineSnapshot, third.bindings.baselineSnapshot);
  assert.notEqual(first.bindings.adoptionReportDigest, third.bindings.adoptionReportDigest);
}));

test('handoff and validation report contracts reject claim elevation and tampering', () => {
  const digest = `sha256:${'a'.repeat(64)}`;
  const bindings = {profileDigest: digest, adoptionConfigDigest: digest, adoptionReportDigest: digest, domainAuthorityDigest: digest, baselineSnapshot: 'git-tree:sha1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'};
  const claims = {checkEvidenceProduced: false, checksExecuted: false, domainApprovalGranted: false, domainAuditCompleted: false, sourceScanPerformed: false};
  const handoff = {format: 'proof-carrying-workflows.craft-plugin-assessment-handoff', version: '1', bindings, selection: {workflowId: 'audit', phase: 'post-release', mode: 'complete', completionIntent: 'assessment-only', meaningfulTests: 'not-applicable', requiredCheckRecipeIds: []}, observations: {releaseClassification: 'published', applicableAuditRecord: {path: '.internal/audit/post-release.md', exists: false, ignored: null, size: null, digest: null}, releaseChecklistRecord: {path: '.internal/release-checklist.md', exists: true, ignored: true, size: 10, digest}, composerQualityScriptsDeclared: {ci: false, ciFull: false, qualityGate: false}}, targetPreservation: {beforeDigest: digest, implementerDigest: digest, unchanged: true}, claims};
  assert.doesNotThrow(() => validateAssessmentHandoff(handoff));
  assert.throws(() => validateAssessmentHandoff({...handoff, claims: {...claims, sourceScanPerformed: true}}), {code: 'craft-assessment.claim-elevation'});
  assert.throws(() => validateAssessmentHandoff({...handoff, bindings: {...bindings, adoptionReportDigest: 'sha256:no'}}), {code: 'craft-assessment.binding-digest'});
  assert.throws(() => validateAssessmentHandoff({...handoff, observations: {...handoff.observations, applicableAuditRecord: {...handoff.observations.applicableAuditRecord, path: '../audit.md'}}}), {code: 'craft-assessment.audit-record'});
  const report = {format: 'proof-carrying-workflows.craft-plugin-assessment-validation', version: '1', decision: 'valid', resultDigest: digest, bindings, targetPreservation: {beforeDigest: digest, validatorDigest: digest, unchanged: true}, validation: {adoptionReportRevalidated: true, authorityBindingsValid: true, resultContractValid: true, technicalValidationOnly: true}, claims};
  assert.doesNotThrow(() => validateAssessmentValidationReport(report));
  assert.throws(() => validateAssessmentValidationReport({...report, validation: {...report.validation, technicalValidationOnly: false}}), {code: 'craft-assessment.validation'});
});

test('offline verification graph has no Git, target-inspection, child-process, or network capability', async () => {
  const source = await readFile(join(packageRoot, 'src/offline.mjs'), 'utf8');
  for (const forbidden of ['craft-plugin-profile/inspection', 'git-adapter', 'node:child_process', 'node:http', 'node:https', 'node:net', 'node:dgram']) assert.equal(source.includes(forbidden), false, forbidden);
  assert.match(source, /@proof-carrying-workflows\/orchestrator\/inspection/u);
});
