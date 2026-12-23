/** @copyright Copyright (c) 2026 LindemannRock */
import {resolve} from 'node:path';
import {inspectProfile} from '@proof-carrying-workflows/orchestrator/cli-api';
import {validateAuthority} from '@proof-carrying-workflows/orchestrator/contracts';
import {inspectRunHandoff, OrchestratorError} from '@proof-carrying-workflows/orchestrator/inspection';
import {buildSuiteCheckpoint, claimIdentityKey, runIdentityKey, SuiteStoreError, validateImportAuthority} from '@proof-carrying-workflows/suite-store';
import {inspectSuiteStore} from '@proof-carrying-workflows/suite-store/inspection';
import {readReviewScope} from '@proof-carrying-workflows/suite-store/tracking';

export const usage = `Usage: pcw draft authority --profile FILE --id ID
       pcw draft mapping --runs DIR --run ID
       pcw draft acceptance --runs DIR --run ID
Append to each: --scope FILE --approved SCOPE_DIGEST --store SUITE_DIR --expected CHECKPOINT

Print one JSON draft to stdout. Use private files. No writes or approvals.
Use an approved scope and retained checkpoint. Review the authority before
run start, the mapping before suite import and the decision before suite claim.
`;

async function prepare([kind, ...args]) {
  const extra = new Map([['authority', ['profile', 'id']], ['mapping', ['runs', 'run']], ['acceptance', ['runs', 'run']]]);
  if (!extra.has(kind)) throw new SuiteStoreError('draft.usage');
  const required = new Set(['scope', 'approved', 'store', 'expected', ...extra.get(kind)]);
  const flags = Object.create(null);
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i].slice(2);
    if (!args[i].startsWith('--') || !required.delete(name) || !args[i+1] || args[i+1].startsWith('--')) {
      throw new SuiteStoreError('draft.usage');
    }
    flags[name] = args[i+1];
  }
  if (required.size) throw new SuiteStoreError('draft.usage');
  const scope = await readReviewScope(resolve(flags.scope), flags.approved);
  const {storeId, workflowId, targetId, claimId, dependencies, implementer, reviewer} = scope;
  const state = await inspectSuiteStore({storePath: resolve(flags.store)});
  const {digest: checkpointDigest} = buildSuiteCheckpoint(state);
  if (state.manifest.storeId !== storeId || checkpointDigest !== flags.expected) {
    throw new SuiteStoreError('draft.checkpoint-mismatch', 3);
  }
  for (const dep of dependencies) {
    if (state.targetHeads.get(dep.targetId)?.snapshot !== dep.sourceSnapshot) throw new SuiteStoreError('draft.snapshot-mismatch', 3);
  }
  const snapshot = state.targetHeads.get(targetId).snapshot;
  if (kind === 'authority') {
    const profile = await inspectProfile(flags.profile);
    if (!profile.workflows.includes(workflowId)) throw new SuiteStoreError('draft.workflow-mismatch', 3);
    const authority = validateAuthority({format: 'proof-carrying-workflows.run-authority', version: '1', id: flags.id,
      profileId: profile.id, profileDigest: profile.digest, workflowId, baselineSnapshot: snapshot, domainAuthorityDigest: flags.approved});
    // The extra field prevents passing an unedited draft to run start.
    return {approval: 'pending', ...authority};
  }

  const runId = flags.run;
  const history = await inspectRunHandoff({storePath: resolve(flags.runs), runId, expectedScopeDigest: flags.approved});
  if (history.state !== 'validated') throw new SuiteStoreError('draft.run-not-validated', 3);
  if (history.workflowId !== workflowId || history.baselineSnapshot !== snapshot ||
      history.implementer !== implementer || history.validator !== reviewer) throw new SuiteStoreError('draft.run-mismatch', 3);
  const {headEventDigest: headDigest, resultDigest, reportDigest, authorityDigest} = history;
  const imported = state.runHeads.get(runIdentityKey({targetId, runId}));
  if (kind === 'mapping') {
    if (imported) throw new SuiteStoreError('draft.already-imported', 3);
    const mapping = validateImportAuthority({format: 'proof-carrying-workflows.orchestrator-v1-import-authority', version: '2',
      id: runId, sourceRunId: runId, sourceHeadDigest: headDigest, targetId, targetSnapshot: snapshot});
    return {approval: 'pending', storeId, checkpointDigest, mapping};
  }
  if (imported?.state !== 'validated' || imported.headDigest !== headDigest) throw new SuiteStoreError('draft.import-required', 3);
  const prior = state.claimHeads.get(claimIdentityKey(scope));
  return {storeId, checkpointDigest, decision: 'pending', targetId, workflowId, claimId, runId, headDigest,
    reviewer, resultDigest, reportDigest, authorityDigest, dependencies, previousClaimDigest: prior?.claimDigest ?? null};
}

export async function runDraft(argv, io) {
  try {
    const draft = await prepare(argv);
    io.stdout.write(JSON.stringify(draft, null, 2) + '\n');
    return 0;
  } catch (error) {
    const safe = error instanceof SuiteStoreError || error instanceof OrchestratorError ? error : new SuiteStoreError('draft.failed', 4);
    io.stderr.write('pcw: ' + safe.code + '\n' + (safe.code === 'draft.usage' ? usage : 'Check the approved scope, saved checkpoint and review stage. No draft produced.\n'));
    return safe.exitCode;
  }
}
