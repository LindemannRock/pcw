/** @copyright Copyright (c) 2026 LindemannRock */
import {verifyStoredRun} from '@proof-carrying-workflows/orchestrator/inspection';
import {canonicalize} from '@proof-carrying-workflows/kernel';

export async function verifyStoredAssessmentRunOffline({storePath, runId}) {
  const summary = await verifyStoredRun({storePath, runId});
  if (summary.workflowId !== 'audit' || summary.profileId !== 'craft-plugin' || summary.state !== 'validated' || summary.decision !== 'valid') throw new Error('craft-assessment.offline-invalid');
  return canonicalize({decision: summary.decision, eventCount: summary.eventCount, headEventDigest: summary.headEventDigest, resultDigest: summary.resultDigest, runId: summary.runId, state: summary.state, valid: true});
}
