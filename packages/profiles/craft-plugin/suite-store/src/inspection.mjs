/** @copyright Copyright (c) 2026 LindemannRock */
import {
  getCraftPluginProfile,
  validateAdoptionConfig,
  validateReportAgainstAdoptionConfig,
} from '@proof-carrying-workflows/craft-plugin-profile';
import {inspectCraftPluginTarget} from '@proof-carrying-workflows/craft-plugin-profile/inspection';
import {COMPARISON_FORMAT, VERSION, WORKFLOW_IDS} from './constants.mjs';
import {buildCraftSuiteProposal, deriveCraftPluginTargetIdentity} from './contracts.mjs';
import {compareStrings, conditionalRecordId, digestPortable} from './digests.mjs';
import {CraftSuiteStoreError, asCraftSuiteStoreError} from './errors.mjs';

function applicableIds(proposal) {
  const ids = new Set();
  for (const workflow of proposal.workflows) {
    workflow.recordInputs.forEach(({id}) => ids.add(id));
    workflow.missingRecordInputIds.forEach((id) => ids.add(id));
  }
  return ids;
}

function ignoredStates(report) {
  const result = new Map();
  for (const record of report.records.canonical) result.set(`craft-record:${record.kind}`, record.ignored);
  for (const record of report.records.conditional) result.set(conditionalRecordId(record.mappingId, record.path), record.ignored);
  return result;
}

function observations(proposal, report) {
  const states = ignoredStates(report);
  const result = new Map();
  for (const workflow of proposal.workflows) {
    for (const input of workflow.recordInputs) result.set(input.id, {id: input.id, digest: input.digest, exists: true, ignored: states.get(input.id)});
    for (const id of workflow.missingRecordInputIds) result.set(id, {id, digest: null, exists: false, ignored: null});
  }
  return result;
}

export async function compareCraftLifecycleRecords({workspaceRoot, pluginTarget, adoptionConfig, checkpointReport}) {
  try {
    const profile = getCraftPluginProfile();
    const config = validateAdoptionConfig(adoptionConfig);
    const expectedReport = validateReportAgainstAdoptionConfig(checkpointReport, config);
    const currentReport = await inspectCraftPluginTarget({workspaceRoot, pluginTarget, adoptionConfig: config});
    const expectedIdentity = deriveCraftPluginTargetIdentity({profile, adoptionConfig: config, report: expectedReport});
    const currentIdentity = deriveCraftPluginTargetIdentity({profile, adoptionConfig: config, report: currentReport});
    if (expectedIdentity.targetId !== currentIdentity.targetId) throw new CraftSuiteStoreError('comparison.target-mismatch');
    const expectedProposal = buildCraftSuiteProposal({profile, adoptionConfig: config, report: expectedReport});
    const currentProposal = buildCraftSuiteProposal({profile, adoptionConfig: config, report: currentReport});
    const ids = new Set([...applicableIds(expectedProposal), ...applicableIds(currentProposal)]);
    const expected = observations(expectedProposal, expectedReport);
    const current = observations(currentProposal, currentReport);
    const results = [...ids].sort(compareStrings).map((id) => {
      const before = expected.get(id) ?? {digest: null, exists: false, ignored: null};
      const after = current.get(id) ?? {digest: null, exists: false, ignored: null};
      const status = !before.exists && after.exists ? 'appeared' : before.exists && !after.exists ? 'missing' : before.digest === after.digest && before.ignored === after.ignored ? 'unchanged' : 'changed';
      return {id, expectedDigest: before.digest, currentDigest: after.digest, expectedIgnored: before.ignored, currentIgnored: after.ignored, status};
    });
    return Object.freeze({
      format: COMPARISON_FORMAT,
      version: VERSION,
      targetId: expectedIdentity.targetId,
      checkpointReportDigest: digestPortable(expectedReport),
      currentReportDigest: digestPortable(currentReport),
      status: results.every(({status}) => status === 'unchanged') ? 'unchanged' : 'drifted',
      workflows: [...WORKFLOW_IDS],
      results,
    });
  } catch (error) {
    throw asCraftSuiteStoreError(error);
  }
}
