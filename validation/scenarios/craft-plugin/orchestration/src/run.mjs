/** @copyright Copyright (c) 2026 LindemannRock */
import {execFile} from 'node:child_process';
import {mkdtemp, realpath, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, isAbsolute, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {
  buildDomainAuthorityPayload,
  computeCraftPluginProfileDigest,
  computeDomainAuthorityDigest,
  getCraftPluginProfile,
  validateAdoptionConfig,
} from '@proof-carrying-workflows/craft-plugin-profile';
import {inspectCraftPluginTarget} from '@proof-carrying-workflows/craft-plugin-profile/inspection';
import {beginRun, interruptRun, startRun, submitRun, validateRun} from '@proof-carrying-workflows/orchestrator';
import {createAssessmentHandoff, createAssessmentValidationReport, digestRecord} from './contracts.mjs';
import {asCraftOrchestrationError, CraftOrchestrationError} from './errors.mjs';
import {captureExactTargetState} from './target-state.mjs';

const execFileAsync = promisify(execFile);
const offlineCli = join(dirname(fileURLToPath(import.meta.url)), 'offline-cli.mjs');

function abort(signal) {
  if (signal?.aborted) throw new CraftOrchestrationError('craft-assessment.interrupted');
}

async function offlineVerify(storePath, runId) {
  const {stdout} = await execFileAsync(process.execPath, [offlineCli, storePath, runId], {cwd: dirname(storePath), encoding: 'utf8', env: {LANG: 'C', LC_ALL: 'C'}, maxBuffer: 1024 * 1024, timeout: 15_000, windowsHide: true});
  return JSON.parse(stdout);
}

export async function runCraftPluginAssessmentPilot(options, hooks = {}) {
  const {workspaceRoot, pluginTarget, adoptionConfig, authorityId, implementer, validator, interrupter = 'pilot-coordinator', signal} = options;
  if (implementer === validator) throw new CraftOrchestrationError('craft-assessment.actor-separation');
  const config = validateAdoptionConfig(adoptionConfig);
  const temporaryParent = options.temporaryParent === undefined ? tmpdir() : options.temporaryParent;
  const parent = await realpath(temporaryParent).catch(() => null);
  if (parent === null || !isAbsolute(parent)) throw new CraftOrchestrationError('craft-assessment.temporary-parent');
  const temporaryRoot = await realpath(await mkdtemp(join(parent, 'pcw-craft-assessment.')));
  const storePath = join(temporaryRoot, 'store');
  let runId;
  let state;
  try {
    abort(signal);
    const before = await captureExactTargetState({workspaceRoot, pluginTarget});
    const profile = getCraftPluginProfile();
    const report = await inspectCraftPluginTarget({workspaceRoot, pluginTarget, adoptionConfig: config});
    const phase = report.release.classification === 'pre-release' ? 'pre-release' : 'post-release';
    const authorityPayload = buildDomainAuthorityPayload({profile, adoptionConfig: config, report, workflowId: 'audit', phase, mode: 'complete', completionIntent: 'assessment-only', meaningfulTests: 'not-applicable', requiredCheckRecipeIds: [], externalCoordinationDecisions: []});
    const authority = {format: 'proof-carrying-workflows.run-authority', version: '1', id: authorityId, profileId: profile.id, profileDigest: computeCraftPluginProfileDigest(profile), workflowId: 'audit', baselineSnapshot: report.repository.initialSnapshot, domainAuthorityDigest: computeDomainAuthorityDigest(authorityPayload)};
    let summary = await startRun({profile, workflowId: 'audit', targetPath: join(workspaceRoot, ...pluginTarget.split('/')), authority, storePath});
    runId = summary.runId;
    state = summary.state;
    await hooks.afterState?.(state);
    abort(signal);
    summary = await beginRun({storePath, runId, implementer});
    state = summary.state;
    await hooks.afterState?.(state);
    abort(signal);
    const implementerState = await captureExactTargetState({workspaceRoot, pluginTarget});
    let handoff = createAssessmentHandoff({profile, adoptionConfig: config, report, authorityPayload, targetStateBeforeDigest: before.digest, implementerTargetStateDigest: implementerState.digest});
    handoff = await hooks.transformHandoff?.(structuredClone(handoff)) ?? handoff;
    summary = await submitRun({storePath, runId, implementer, resultBytes: Buffer.from(stableStringify(handoff), 'utf8')});
    state = summary.state;
    await hooks.afterState?.(state);
    abort(signal);
    const validatorReport = await inspectCraftPluginTarget({workspaceRoot, pluginTarget, adoptionConfig: config});
    if (digestRecord(validatorReport) !== authorityPayload.adoptionReportDigest) throw new CraftOrchestrationError('craft-assessment.report-changed');
    const validatorState = await captureExactTargetState({workspaceRoot, pluginTarget});
    const validationReport = createAssessmentValidationReport({handoff, profile, adoptionConfig: config, report: validatorReport, authorityPayload, targetStateBeforeDigest: before.digest, validatorTargetStateDigest: validatorState.digest});
    summary = await validateRun({storePath, runId, validator, decision: 'valid', reportBytes: Buffer.from(stableStringify(validationReport), 'utf8')});
    state = summary.state;
    await hooks.afterState?.(state);
    const finalState = await captureExactTargetState({workspaceRoot, pluginTarget});
    if (finalState.digest !== before.digest) throw new CraftOrchestrationError('craft-assessment.target-changed');
    await hooks.beforeOffline?.();
    const offline = await offlineVerify(storePath, runId);
    return {
      format: 'proof-carrying-workflows.craft-plugin-assessment-smoke-result',
      version: '1',
      run: offline,
      bindings: handoff.bindings,
      resultDigest: digestRecord(handoff),
      validationReportDigest: digestRecord(validationReport),
      target: {beforeDigest: before.digest, afterDigest: finalState.digest, fileCount: before.fileCount, unchanged: true},
      observations: handoff.observations,
      claims: handoff.claims,
      cleanup: {temporaryResourcesCleaned: true},
      limitations: {actorIdentityAuthenticated: false, auditCompleted: false, checksExecuted: false, evidenceProduced: false, runnerProvenanceAuthenticated: false, storeHeadExternallyAnchored: false},
    };
  } catch (error) {
    if (runId !== undefined && ['externally-authorized', 'in-progress', 'awaiting-validation'].includes(state)) await interruptRun({storePath, runId, actorId: interrupter, reason: 'assessment pilot interrupted before technical validation'}).catch(() => {});
    throw asCraftOrchestrationError(error);
  } finally {
    await rm(temporaryRoot, {recursive: true, force: true});
  }
}
