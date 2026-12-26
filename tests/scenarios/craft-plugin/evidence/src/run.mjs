/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash, generateKeyPairSync} from 'node:crypto';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {
  buildDomainAuthorityPayload,
  computeCraftPluginProfileDigest,
  getCraftPluginProfile,
} from '@proof-carrying-workflows/craft-plugin-profile';
import {inspectCraftPluginTarget, verifyResultCandidateCommitments} from '@proof-carrying-workflows/craft-plugin-profile/inspection';
import {
  bindCraftEvidenceAuthority,
  computeCraftExecutionAuthorityDigest,
  materializeCraftEvidenceProposal,
  validateCraftExecutionBinding,
} from '@proof-carrying-workflows/craft-plugin-evidence';
import {inspectCraftEvidenceResolution} from '@proof-carrying-workflows/craft-plugin-evidence/inspection';
import {runGitEvidence} from '@proof-carrying-workflows/evidence';
import {evidenceRecordsFromArtifact, verifyEvidenceRunArtifact} from '@proof-carrying-workflows/evidence/verification';
import {composeGitEvaluation} from '@proof-carrying-workflows/composition';
import {verifyEvaluationArtifact} from '@proof-carrying-workflows/composition/verification';
import {createLinkedProofBundle, verifyLinkedProofBundle} from '@proof-carrying-workflows/linked-proof';
import {
  computeTrustPolicyDigest,
  createEvidenceAttestation,
  keyIdFromPublicKey,
  publicKeyRecordFromKey,
  verifyLinkedProofWithEvidenceAttestation,
} from '@proof-carrying-workflows/authenticated-provenance';
import {beginRun, interruptRun, startRun, submitRun, validateRun, verifyStoredRun} from '@proof-carrying-workflows/orchestrator';
import {
  inspectRunAuthorityReference,
  inspectRunResultReference,
} from '@proof-carrying-workflows/orchestrator/inspection';
import {syntheticAdoptionConfig} from './config.mjs';
import {CraftEvidenceValidationError} from './errors.mjs';
import {createSyntheticCraftFixture} from './fixture.mjs';

function trustMaterial() {
  const {privateKey, publicKey} = generateKeyPairSync('ed25519');
  const keyId = keyIdFromPublicKey(publicKey);
  const trustPolicy = {
    version: '1', format: 'proof-carrying-workflows.evidence-runner-trust-policy', id: 'synthetic-runner-policy', generation: 1,
    keys: [{keyId, algorithm: 'ed25519', publicKey: publicKeyRecordFromKey(publicKey), roles: ['evidence-runner'], status: 'active'}],
  };
  return {privateKey, trustPolicy, trustPolicyDigest: computeTrustPolicyDigest(trustPolicy)};
}

function exactRecord(value, keys) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new CraftEvidenceValidationError('validation.anchor-invalid');
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) throw new CraftEvidenceValidationError('validation.anchor-invalid');
}

async function validateHandoff({handoff, plan, trustPolicy, anchors, storePath, workspaceRoot, pluginTarget}) {
  exactRecord(anchors, [
    'expectedExecutionAuthorityDigest',
    'expectedLinkedAuthorityDigest',
    'expectedTrustPolicyDigest',
    'expectedRunId',
    'expectedRunAuthority',
  ]);
  if (handoff?.format !== 'proof-carrying-workflows.synthetic-craft-evidence-handoff' || handoff?.version !== '1') throw new CraftEvidenceValidationError('validation.handoff-invalid');
  if (handoff.runId !== anchors.expectedRunId) throw new CraftEvidenceValidationError('validation.handoff-invalid');
  const binding = handoff.binding;
  const normalizedBinding = validateCraftExecutionBinding(binding, {
    plan,
    expectedExecutionAuthorityDigest: anchors.expectedExecutionAuthorityDigest,
    expectedLinkedAuthorityDigest: anchors.expectedLinkedAuthorityDigest,
    trustPolicy,
    expectedTrustPolicyDigest: anchors.expectedTrustPolicyDigest,
  });
  if (stableStringify(handoff.binding) !== stableStringify(normalizedBinding)) throw new CraftEvidenceValidationError('validation.binding-mismatch');
  if (stableStringify(binding.runAuthority) !== stableStringify(anchors.expectedRunAuthority)) throw new CraftEvidenceValidationError('validation.run-authority-mismatch');
  const runAuthorityBytes = Buffer.from(stableStringify(anchors.expectedRunAuthority), 'utf8');
  const expectedRunAuthorityReference = {
    digest: `sha256:${createHash('sha256').update(runAuthorityBytes).digest('hex')}`,
    size: runAuthorityBytes.length,
  };
  const storedRunAuthorityReference = await inspectRunAuthorityReference({storePath, runId: anchors.expectedRunId});
  if (stableStringify(storedRunAuthorityReference) !== stableStringify(expectedRunAuthorityReference)) throw new CraftEvidenceValidationError('validation.run-authority-mismatch');
  const craft = binding.executionAuthority.craft;
  const commitment = await verifyResultCandidateCommitments({
    workspaceRoot,
    pluginTarget,
    adoptionConfig: craft.adoptionConfig,
    authorityPayload: craft.domainAuthority,
  });
  const resultSnapshot = commitment.resultSnapshot;
  const evidence = verifyEvidenceRunArtifact(handoff.evidenceArtifact);
  const records = evidenceRecordsFromArtifact(handoff.evidenceArtifact);
  const requiredIds = binding.executionAuthority.craft.domainAuthority.requiredCheckRecipeIds;
  if (stableStringify(records.map(({id}) => id)) !== stableStringify(requiredIds) || records.some((record) => record.resultSnapshot !== resultSnapshot)) {
    throw new CraftEvidenceValidationError('validation.evidence-mismatch');
  }
  const evaluation = verifyEvaluationArtifact(handoff.evaluationArtifact);
  const linked = verifyLinkedProofBundle(handoff.linkedProofBundle, {expectedAuthorityDigest: anchors.expectedLinkedAuthorityDigest});
  const authenticated = verifyLinkedProofWithEvidenceAttestation({linkedProofBundle: handoff.linkedProofBundle, evidenceAttestation: handoff.evidenceAttestation}, {
    expectedLinkedAuthorityDigest: anchors.expectedLinkedAuthorityDigest,
    trustPolicy,
    expectedTrustPolicyDigest: anchors.expectedTrustPolicyDigest,
  });
  if (linked.decision !== evaluation.decision || authenticated.evaluationDecision !== evaluation.decision || evidence.artifactDigest !== handoff.evidenceArtifact.integrity.digest) {
    throw new CraftEvidenceValidationError('validation.linkage-mismatch');
  }
  return {decision: evaluation.decision, resultSnapshot, evidenceArtifactDigest: evidence.artifactDigest, linkedProofBundleDigest: linked.bundleDigest, signatureValid: authenticated.signatureValid, policyAuthorized: authenticated.policyAuthorized};
}

/** Run the bounded synthetic candidate-file vertical. No DDEV or Act recipe is selected. */
export async function runSyntheticCraftEvidencePilot(options = {}, hooks = {}) {
  const fixture = await createSyntheticCraftFixture(options.temporaryParent);
  const storePath = `${fixture.temporaryRoot}/store`;
  let runId;
  let runState;
  let submitted = false;
  try {
    const profile = getCraftPluginProfile();
    const adoptionConfig = syntheticAdoptionConfig();
    const adoptionReport = await inspectCraftPluginTarget({workspaceRoot: fixture.workspaceRoot, pluginTarget: fixture.pluginTarget, adoptionConfig});
    const domainAuthority = buildDomainAuthorityPayload({
      profile, adoptionConfig, report: adoptionReport, workflowId: 'audit', phase: 'pre-release', mode: 'complete',
      completionIntent: 'package-change-set', meaningfulTests: 'not-applicable', requiredCheckRecipeIds: ['fixture-local-check'], externalCoordinationDecisions: [],
    });
    const authorization = {
      version: '1', id: 'synthetic-kernel-authorization', baselineSnapshot: adoptionReport.repository.initialSnapshot,
      allowedPathSelectors: [{kind: 'path', value: 'src/value.txt'}, {kind: 'path', value: 'tests/value.txt'}],
      deniedPathSelectors: [], allowedActions: ['modify'], requiredEvidence: ['fixture-local-check'],
    };
    const claims = {version: '1', claims: [{id: 'synthetic-claim', state: 'current', snapshot: adoptionReport.repository.initialSnapshot, pathDependencySelectors: [{kind: 'path', value: 'README.md'}]}]};
    const trust = trustMaterial();
    let resolution = await inspectCraftEvidenceResolution({
      targetPath: fixture.repositoryPath, profile, adoptionConfig, adoptionReport, domainAuthority,
      selections: [{
        recipeId: 'fixture-local-check', executablePath: fixture.checkPath, workingDirectory: '.',
        environment: {PCW_FIXTURE_OUTCOME: options.outcome ?? 'pass'}, timeoutMilliseconds: options.timeoutMilliseconds ?? 2_000,
        maxOutputBytes: options.maxOutputBytes ?? 1024 * 1024,
      }],
    });
    resolution = await hooks.transformResolution?.(structuredClone(resolution)) ?? resolution;
    const orchestration = {
      authorityId: 'synthetic-craft-execution', profileId: profile.id, profileDigest: computeCraftPluginProfileDigest(profile),
      workflowId: 'audit', baselineSnapshot: adoptionReport.repository.initialSnapshot,
    };
    const {proposal, plan} = materializeCraftEvidenceProposal({
      resolution, profile, adoptionConfig, adoptionReport, domainAuthority, orchestration, authorization, claims,
      planId: 'synthetic-fixture-plan', runnerTrustPolicy: {id: trust.trustPolicy.id, generation: trust.trustPolicy.generation, digest: trust.trustPolicyDigest},
    });
    const proposedExecutionAuthority = {...proposal, format: 'proof-carrying-workflows.craft-plugin-execution-authority'};
    const externalAnchors = {
      expectedExecutionAuthorityDigest: computeCraftExecutionAuthorityDigest(proposedExecutionAuthority),
      expectedLinkedAuthorityDigest: proposal.linkedAuthorityDigest,
      expectedTrustPolicyDigest: trust.trustPolicyDigest,
    };
    await hooks.beforeExternalBinding?.({proposal: structuredClone(proposal), plan: structuredClone(plan), externalAnchors: structuredClone(externalAnchors)});
    const bindingInputs = await hooks.transformBindingInputs?.({proposal: structuredClone(proposal), plan: structuredClone(plan), externalAnchors: structuredClone(externalAnchors)}) ?? {proposal, plan, externalAnchors};
    const activePlan = bindingInputs.plan;
    const binding = bindCraftEvidenceAuthority({proposal: bindingInputs.proposal, plan: activePlan, ...bindingInputs.externalAnchors, trustPolicy: trust.trustPolicy});

    let summary = await startRun({profile, workflowId: 'audit', targetPath: fixture.repositoryPath, authority: binding.runAuthority, storePath});
    runId = summary.runId; runState = summary.state;
    const validatorAnchors = {
      expectedExecutionAuthorityDigest: externalAnchors.expectedExecutionAuthorityDigest,
      expectedLinkedAuthorityDigest: externalAnchors.expectedLinkedAuthorityDigest,
      expectedTrustPolicyDigest: externalAnchors.expectedTrustPolicyDigest,
      expectedRunId: runId,
      expectedRunAuthority: structuredClone(binding.runAuthority),
    };
    summary = await beginRun({storePath, runId, implementer: 'synthetic-implementer'});
    runState = summary.state;
    await fixture.makeAuthorizedChange();
    await hooks.afterCandidateChange?.(fixture);
    const firstCommitment = await verifyResultCandidateCommitments({workspaceRoot: fixture.workspaceRoot, pluginTarget: fixture.pluginTarget, adoptionConfig, authorityPayload: domainAuthority});
    await hooks.beforeEvidence?.(fixture);
    const evidenceArtifact = await runGitEvidence({repositoryPath: fixture.repositoryPath, baselineRevision: 'HEAD', plan: activePlan});
    const records = evidenceRecordsFromArtifact(evidenceArtifact);
    if (stableStringify(records.map(({id}) => id)) !== stableStringify(domainAuthority.requiredCheckRecipeIds) || records.some(({resultSnapshot}) => resultSnapshot !== firstCommitment.resultSnapshot)) {
      throw new CraftEvidenceValidationError('validation.snapshot-mismatch');
    }
    await hooks.afterEvidence?.(fixture);
    const secondCommitment = await verifyResultCandidateCommitments({workspaceRoot: fixture.workspaceRoot, pluginTarget: fixture.pluginTarget, adoptionConfig, authorityPayload: domainAuthority});
    if (secondCommitment.resultSnapshot !== firstCommitment.resultSnapshot) throw new CraftEvidenceValidationError('validation.candidate-drift');
    const evaluationArtifact = await composeGitEvaluation({version: '1', capture: {mode: 'working-tree', repositoryPath: fixture.repositoryPath, baselineRevision: 'HEAD'}, authorization, evidence: {version: '1', records}, claims});
    const linkedProofBundle = createLinkedProofBundle({version: '1', authorization, evidencePlan: {id: plan.id, fullPlanDigest: proposal.plan.fullPlanDigest}, expectedAuthorityDigest: externalAnchors.expectedLinkedAuthorityDigest, evidenceArtifact, evaluationArtifact});
    const evidenceAttestation = createEvidenceAttestation({version: '1', evidenceArtifact, expectedLinkedAuthorityDigest: externalAnchors.expectedLinkedAuthorityDigest, trustPolicy: trust.trustPolicy, expectedTrustPolicyDigest: trust.trustPolicyDigest, privateKey: trust.privateKey});
    verifyLinkedProofWithEvidenceAttestation({linkedProofBundle, evidenceAttestation}, {expectedLinkedAuthorityDigest: externalAnchors.expectedLinkedAuthorityDigest, trustPolicy: trust.trustPolicy, expectedTrustPolicyDigest: trust.trustPolicyDigest});
    let handoff = {format: 'proof-carrying-workflows.synthetic-craft-evidence-handoff', version: '1', runId, binding, evidenceArtifact, evaluationArtifact, linkedProofBundle, evidenceAttestation};
    handoff = await hooks.transformHandoffBeforeSubmission?.(structuredClone(handoff)) ?? handoff;
    const handoffBytes = Buffer.from(stableStringify(handoff), 'utf8');
    const submittedCommitment = {digest: `sha256:${createHash('sha256').update(handoffBytes).digest('hex')}`, size: handoffBytes.length};
    summary = await submitRun({storePath, runId, implementer: 'synthetic-implementer', resultBytes: handoffBytes});
    runState = summary.state;
    submitted = true;
    const storedResult = await inspectRunResultReference({storePath, runId});
    if (summary.resultDigest !== submittedCommitment.digest || stableStringify(storedResult) !== stableStringify(submittedCommitment)) throw new CraftEvidenceValidationError('validation.submission-mismatch');
    await hooks.beforeValidation?.(fixture);
    const parsedSubmittedHandoff = JSON.parse(handoffBytes.toString('utf8'));
    const validatorHandoff = await hooks.transformValidatorHandoff?.(structuredClone(parsedSubmittedHandoff)) ?? parsedSubmittedHandoff;
    let validation = null;
    let validatorDecision = 'valid';
    let technicalReport;
    try {
      if (`sha256:${createHash('sha256').update(Buffer.from(stableStringify(validatorHandoff), 'utf8')).digest('hex')}` !== submittedCommitment.digest) {
        throw new CraftEvidenceValidationError('validation.submission-mismatch');
      }
      validation = await validateHandoff({
        handoff: validatorHandoff,
        plan: activePlan,
        trustPolicy: trust.trustPolicy,
        anchors: validatorAnchors,
        storePath,
        workspaceRoot: fixture.workspaceRoot,
        pluginTarget: fixture.pluginTarget,
      });
      if (validation.resultSnapshot !== firstCommitment.resultSnapshot) throw new CraftEvidenceValidationError('validation.snapshot-mismatch');
      technicalReport = {
        version: '1', run: {runId},
        anchors: {executionAuthorityDigest: validatorAnchors.expectedExecutionAuthorityDigest, linkedAuthorityDigest: validatorAnchors.expectedLinkedAuthorityDigest, trustPolicyDigest: validatorAnchors.expectedTrustPolicyDigest},
        proof: {evidenceArtifactDigest: validation.evidenceArtifactDigest, linkedProofBundleDigest: validation.linkedProofBundleDigest, signatureValid: validation.signatureValid, policyAuthorized: validation.policyAuthorized},
        evaluation: {decision: validation.decision},
        domain: {technicalValidationOnly: true, auditClosure: false, approval: false, identityAuthenticated: false},
      };
    } catch (error) {
      validatorDecision = 'invalid';
      const code = typeof error?.code === 'string' && /^[A-Za-z0-9._:-]{1,128}$/u.test(error.code) ? error.code : 'validation.invalid';
      technicalReport = {
        version: '1', run: {runId},
        anchors: {executionAuthorityDigest: validatorAnchors.expectedExecutionAuthorityDigest, linkedAuthorityDigest: validatorAnchors.expectedLinkedAuthorityDigest, trustPolicyDigest: validatorAnchors.expectedTrustPolicyDigest},
        validation: {technicalValidationOnly: true, decision: 'invalid', failureCode: code},
        domain: {auditClosure: false, approval: false, identityAuthenticated: false},
      };
    }
    summary = await validateRun({storePath, runId, validator: 'synthetic-validator', decision: validatorDecision, reportBytes: Buffer.from(stableStringify(technicalReport), 'utf8')});
    runState = summary.state;
    const simulatedExternallyRetainedHeadDigest = summary.headEventDigest;
    const offline = await verifyStoredRun({storePath, runId});
    if (offline.headEventDigest !== simulatedExternallyRetainedHeadDigest) throw new CraftEvidenceValidationError('validation.head-anchor-mismatch');
    return {
      version: '1', format: 'proof-carrying-workflows.synthetic-craft-evidence-result',
      run: offline, evaluationDecision: validation?.decision ?? null, evidenceResult: records[0].result,
      bindings: {executionAuthorityDigest: binding.executionAuthorityDigest, linkedAuthorityDigest: externalAnchors.expectedLinkedAuthorityDigest, trustPolicyDigest: trust.trustPolicyDigest, resultSnapshot: firstCommitment.resultSnapshot, simulatedExternallyRetainedHeadDigest},
      cleanup: {temporaryResourcesCleaned: true},
      limitations: {syntheticOnly: true, ddevRuntimeProvenance: false, actRuntimeProvenance: false, auditClosure: false, approval: false, identityAuthenticated: false, baseAuthority: false, hostileSandbox: false, filesystemLock: false},
    };
  } catch (error) {
    if (!submitted && runId !== undefined && ['externally-authorized', 'in-progress'].includes(runState)) {
      const interrupted = await interruptRun({storePath, runId, actorId: 'synthetic-coordinator', reason: 'synthetic evidence pilot failed before result submission'}).catch(() => null);
      if (interrupted !== null) await hooks.afterInterrupt?.(interrupted);
    }
    throw error;
  } finally {
    await fixture.cleanup();
  }
}

export {validateHandoff as validateSyntheticCraftEvidenceHandoff};
