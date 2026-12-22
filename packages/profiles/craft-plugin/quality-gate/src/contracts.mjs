/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize} from '@proof-carrying-workflows/kernel';
import {deriveCraftPluginTargetId} from '@proof-carrying-workflows/craft-plugin-suite-store';
import {computeClaimDigest, validateClaim} from '@proof-carrying-workflows/suite-store/contracts';
import {verifyRunnerPrivateNetworkEnvelope} from '@proof-carrying-workflows/runner-private-network-profile/verification';

import {fail} from './errors.mjs';

const DIGEST = /^sha256:[0-9a-f]{64}$/u;
const SNAPSHOT = /^git-tree:(?:sha1:[0-9a-f]{40}|sha256:[0-9a-f]{64})$/u;
const INPUT_IDS = Object.freeze(['base', 'candidate', 'logging', 'vendor']);

function exact(value, keys, code) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join('\0') !== [...keys].sort().join('\0')) fail(code);
}
function digest(value, code) { if (typeof value !== 'string' || !DIGEST.test(value)) fail(code); }
function target(value, code) {
  exact(value, ['composerPackage', 'craftHandle', 'snapshot'], code);
  if (!SNAPSHOT.test(value.snapshot)) fail(code);
  return {...value, targetId: deriveCraftPluginTargetId(value)};
}
function sortedInputs(values, code) {
  if (!Array.isArray(values) || values.length !== INPUT_IDS.length) fail(code);
  const rows = values.map((value) => {
    exact(value, ['id', 'digest'], code); digest(value.digest, code); return value;
  });
  if (rows.map(({id}) => id).join(',') !== INPUT_IDS.join(',')) fail(code);
  return rows;
}

export function buildCraftQualityGateClaimBundle(request) {
  const code = 'craft-quality-gate.request-invalid';
  exact(request, ['runtime', 'target', 'sharedTargets', 'inputEvidence', 'previousClaimDigest'], code);
  exact(request.runtime, ['envelope', 'plan', 'authority', 'expectedPlanDigest', 'expectedAuthorityDigest', 'trustPolicy', 'expectedTrustPolicyDigest'], code);
  digest(request.runtime.expectedPlanDigest, code); digest(request.runtime.expectedAuthorityDigest, code); digest(request.runtime.expectedTrustPolicyDigest, code);
  const subject = target(request.target, code);
  if (!Array.isArray(request.sharedTargets) || request.sharedTargets.length !== 2) fail(code);
  const shared = request.sharedTargets.map((entry) => {
    exact(entry, ['inputId', 'target'], code);
    if (!['base', 'logging'].includes(entry.inputId)) fail(code);
    return {inputId: entry.inputId, ...target(entry.target, code)};
  }).sort((a, b) => a.inputId.localeCompare(b.inputId));
  if (shared.map(({inputId}) => inputId).join(',') !== 'base,logging' || new Set(shared.map(({targetId}) => targetId)).size !== shared.length) fail(code);
  const inputEvidence = sortedInputs(request.inputEvidence, code);
  if (request.previousClaimDigest !== null) digest(request.previousClaimDigest, code);

  let verification;
  try { verification = verifyRunnerPrivateNetworkEnvelope(request.runtime.envelope, request.runtime); } catch { fail('craft-quality-gate.runtime-invalid'); }
  if (verification.classification !== 'pass' || verification.cleanupConfirmed !== true) fail('craft-quality-gate.runtime-not-passing');
  if (request.runtime.authority.application.authority.candidate.resultSnapshot !== subject.snapshot) fail('craft-quality-gate.subject-mismatch');
  const authorityInputs = new Map(request.runtime.authority.application.authority.runtime.inputs.map((entry) => [entry.id, entry.contentDigest]));
  for (const input of inputEvidence) if (authorityInputs.get(input.id) !== input.digest) fail('craft-quality-gate.input-mismatch');

  const dependencies = [
    {targetId: subject.targetId, sourceSnapshot: subject.snapshot, selectors: [{kind: 'glob', value: '**'}]},
    ...shared.map((entry) => ({targetId: entry.targetId, sourceSnapshot: entry.snapshot, selectors: [{kind: 'glob', value: '**'}]})),
  ].sort((a, b) => `${a.targetId}\0${a.sourceSnapshot}`.localeCompare(`${b.targetId}\0${b.sourceSnapshot}`));
  const evidence = [
    ...inputEvidence.map((entry) => ({id: `input:${entry.id}`, digest: entry.digest})),
    {id: 'runtime:evidence-artifact', digest: verification.evidenceArtifactDigest},
    {id: 'runtime:observation', digest: verification.observationDigest},
    {id: 'runtime:plan', digest: verification.planDigest},
  ].sort((a, b) => a.id.localeCompare(b.id));
  const claim = validateClaim({
    format: 'proof-carrying-workflows.suite-claim', version: '2', claimId: 'composer-ci-full', workflowId: 'quality-gate',
    subject: {targetId: subject.targetId, snapshot: subject.snapshot}, state: 'current',
    basis: {authorityDigest: verification.authorityDigest, recordInputs: [], evidence, supportingRun: null},
    dependencies, previousClaimDigest: request.previousClaimDigest,
  });
  return canonicalize({
    format: 'proof-carrying-workflows.craft-quality-gate-claim-bundle', version: '1', gateId: 'composer-ci-full',
    claim, claimDigest: computeClaimDigest(claim),
    liveInputs: [{id: 'vendor', digest: inputEvidence.find(({id}) => id === 'vendor').digest, currentness: 'as-recorded'}],
    meaning: {technicalGatePassed: true, domainCurrentness: 'not-asserted', auditClosure: 'not-asserted', releaseReadiness: 'not-asserted'},
  });
}

export function validateCraftQualityGateClaimBundle(value) {
  const code = 'craft-quality-gate.bundle-invalid';
  exact(value, ['format', 'version', 'gateId', 'claim', 'claimDigest', 'liveInputs', 'meaning'], code);
  if (value.format !== 'proof-carrying-workflows.craft-quality-gate-claim-bundle' || value.version !== '1' || value.gateId !== 'composer-ci-full') fail(code);
  const claim = validateClaim(value.claim); digest(value.claimDigest, code);
  if (computeClaimDigest(claim) !== value.claimDigest) fail(code);
  if (!Array.isArray(value.liveInputs) || value.liveInputs.length !== 1 || value.liveInputs[0].id !== 'vendor' || value.liveInputs[0].currentness !== 'as-recorded') fail(code);
  digest(value.liveInputs[0].digest, code);
  exact(value.meaning, ['technicalGatePassed', 'domainCurrentness', 'auditClosure', 'releaseReadiness'], code);
  if (value.meaning.technicalGatePassed !== true || Object.entries(value.meaning).filter(([key]) => key !== 'technicalGatePassed').some(([, status]) => status !== 'not-asserted')) fail(code);
  return canonicalize(value);
}
