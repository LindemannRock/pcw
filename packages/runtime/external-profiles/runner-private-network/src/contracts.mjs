/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';
import {validateExternalRuntimePlan, deriveExternalRuntimeAuthority} from '@proof-carrying-workflows/external-runtime/contracts';
import {verifyEvidenceRunArtifact} from '@proof-carrying-workflows/evidence/verification';

import {
  AUTHORITY_FORMAT, CHALLENGE, DIGEST, ENVELOPE_FORMAT, ID, OBSERVATION_FORMAT,
  PLAN_FORMAT, POLICY_FORMAT, ROLE, SNAPSHOT, SUBJECT_FORMAT, VERSION,
} from './constants.mjs';
import {digestValue} from './digests.mjs';
import {asProfileError, fail} from './errors.mjs';

const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/u;

function exact(value, keys, code) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) ||
    Object.keys(value).sort().join('\0') !== [...keys].sort().join('\0')) fail(code);
}
function requireValue(value, code) { if (!value) fail(code); }
function requireDigest(value, code) { requireValue(typeof value === 'string' && DIGEST.test(value), code); }
function same(left, right) { return stableStringify(canonicalize(left)) === stableStringify(canonicalize(right)); }

function validateReference(value, code) {
  exact(value, ['id', 'contentDigest'], code);
  requireValue(ID.test(value.id), code); requireDigest(value.contentDigest, code);
}

function validateDatabase(value, code) {
  exact(value, ['id', 'image', 'platform', 'alias', 'environmentDigest', 'readiness', 'security', 'resources'], code);
  requireValue(value.id === 'database' && value.alias === 'db', code);
  exact(value.image, ['contentId'], code); requireDigest(value.image.contentId, code);
  exact(value.platform, ['os', 'architecture'], code);
  requireValue(value.platform.os === 'linux' && ['amd64', 'arm64'].includes(value.platform.architecture), code);
  requireDigest(value.environmentDigest, code);
  exact(value.readiness, ['tool', 'argumentsDigest', 'intervalMilliseconds', 'timeoutMilliseconds', 'retries'], code);
  validateReference(value.readiness.tool, code); requireDigest(value.readiness.argumentsDigest, code);
  requireValue(Number.isSafeInteger(value.readiness.intervalMilliseconds) && value.readiness.intervalMilliseconds >= 100 && value.readiness.intervalMilliseconds <= 10_000, code);
  requireValue(Number.isSafeInteger(value.readiness.timeoutMilliseconds) && value.readiness.timeoutMilliseconds >= 100 && value.readiness.timeoutMilliseconds <= 10_000, code);
  requireValue(Number.isSafeInteger(value.readiness.retries) && value.readiness.retries >= 1 && value.readiness.retries <= 120, code);
  exact(value.security, ['privileged', 'capabilities', 'devices', 'hostSocket', 'publishedPorts'], code);
  requireValue(value.security.privileged === false && value.security.capabilities === 'drop-all' &&
    Array.isArray(value.security.devices) && value.security.devices.length === 0 && value.security.hostSocket === false &&
    Array.isArray(value.security.publishedPorts) && value.security.publishedPorts.length === 0, code);
  exact(value.resources, ['memoryBytes', 'pids'], code);
  requireValue(Number.isSafeInteger(value.resources.memoryBytes) && value.resources.memoryBytes >= 268_435_456 && value.resources.memoryBytes <= 8_589_934_592, code);
  requireValue(Number.isSafeInteger(value.resources.pids) && value.resources.pids >= 32 && value.resources.pids <= 2048, code);
}

function validateNetwork(value, code) {
  exact(value, ['mode', 'internal', 'egress', 'publishedPorts', 'aliases'], code);
  requireValue(value.mode === 'runner-private' && value.internal === true && value.egress === 'none' &&
    Array.isArray(value.publishedPorts) && value.publishedPorts.length === 0 &&
    Array.isArray(value.aliases) && value.aliases.length === 1 && value.aliases[0] === 'db', code);
}

function validateCleanup(value, code) {
  exact(value, ['ownership', 'resources', 'zeroResidueRequired', 'crashRecovery'], code);
  requireValue(value.ownership === 'runner-ephemeral-only' && value.zeroResidueRequired === true && value.crashRecovery === 'not-claimed', code);
  requireValue(Array.isArray(value.resources) && value.resources.join(',') === 'application-container,database-container,network,temp-config', code);
}

export function validateRunnerPrivateNetworkPlan(value) {
  const code = 'runner-private-network.plan-invalid';
  try {
    exact(value, ['version', 'format', 'id', 'challenge', 'applicationTemplate', 'database', 'network', 'cleanup'], code);
    requireValue(value.version === VERSION && value.format === PLAN_FORMAT && ID.test(value.id) && CHALLENGE.test(value.challenge), code);
    let template;
    try { template = validateExternalRuntimePlan(value.applicationTemplate); } catch (error) {
      const suffix = typeof error?.code === 'string' && /^external-runtime\.[a-z0-9.-]+$/u.test(error.code) ? error.code.slice('external-runtime.'.length) : 'invalid';
      fail(`runner-private-network.application-template-${suffix}`);
    }
    requireValue(template.challenge === value.challenge && template.network.mode === 'none' && template.network.publishedPorts.length === 0 &&
      template.cleanup.resourceKinds.join(',') === 'temp-config,container', 'runner-private-network.application-template-invalid');
    validateDatabase(value.database, 'runner-private-network.database-invalid');
    validateNetwork(value.network, 'runner-private-network.network-invalid');
    validateCleanup(value.cleanup, 'runner-private-network.cleanup-invalid');
    return canonicalize({...value, applicationTemplate: template});
  } catch (error) { throw asProfileError(error, code); }
}

export function computeRunnerPrivateNetworkPlanDigest(value) {
  return digestValue({version: VERSION, format: `${PLAN_FORMAT}-content`, plan: validateRunnerPrivateNetworkPlan(value)});
}

export function deriveRunnerPrivateNetworkAuthority(planValue, runtimeTrustPolicy) {
  const plan = validateRunnerPrivateNetworkPlan(planValue);
  const code = 'runner-private-network.authority-invalid';
  exact(runtimeTrustPolicy, ['id', 'generation', 'digest'], code);
  requireValue(ID.test(runtimeTrustPolicy.id) && Number.isSafeInteger(runtimeTrustPolicy.generation) && runtimeTrustPolicy.generation > 0, code);
  requireDigest(runtimeTrustPolicy.digest, code);
  const templateAuthority = deriveExternalRuntimeAuthority(plan.applicationTemplate, runtimeTrustPolicy);
  return canonicalize({
    version: VERSION, format: AUTHORITY_FORMAT, id: plan.id, challenge: plan.challenge,
    fullPlanDigest: computeRunnerPrivateNetworkPlanDigest(plan),
    application: {authority: templateAuthority, authorityDigest: digestValue(templateAuthority)},
    database: plan.database, network: plan.network, cleanup: plan.cleanup, runtimeTrustPolicy,
  });
}

export function validateRunnerPrivateNetworkAuthority(value) {
  const code = 'runner-private-network.authority-invalid';
  try {
    exact(value, ['version', 'format', 'id', 'challenge', 'fullPlanDigest', 'application', 'database', 'network', 'cleanup', 'runtimeTrustPolicy'], code);
    requireValue(value.version === VERSION && value.format === AUTHORITY_FORMAT && ID.test(value.id) && CHALLENGE.test(value.challenge), code);
    requireDigest(value.fullPlanDigest, code);
    exact(value.application, ['authority', 'authorityDigest'], code); requireDigest(value.application.authorityDigest, code);
    requireValue(digestValue(value.application.authority) === value.application.authorityDigest, code);
    validateDatabase(value.database, code); validateNetwork(value.network, code); validateCleanup(value.cleanup, code);
    exact(value.runtimeTrustPolicy, ['id', 'generation', 'digest'], code);
    requireValue(ID.test(value.runtimeTrustPolicy.id) && Number.isSafeInteger(value.runtimeTrustPolicy.generation) && value.runtimeTrustPolicy.generation > 0, code);
    requireDigest(value.runtimeTrustPolicy.digest, code);
    return canonicalize(value);
  } catch (error) { throw asProfileError(error, code); }
}

export function computeRunnerPrivateNetworkAuthorityDigest(value) {
  return digestValue({version: VERSION, format: `${AUTHORITY_FORMAT}-content`, authority: validateRunnerPrivateNetworkAuthority(value)});
}

export function validatePlanAgainstRunnerPrivateNetworkAuthority(planValue, authorityValue) {
  const plan = validateRunnerPrivateNetworkPlan(planValue);
  const authority = validateRunnerPrivateNetworkAuthority(authorityValue);
  requireValue(authority.fullPlanDigest === computeRunnerPrivateNetworkPlanDigest(plan) &&
    same(authority, deriveRunnerPrivateNetworkAuthority(plan, authority.runtimeTrustPolicy)), 'runner-private-network.plan-authority-mismatch');
  return authority;
}

function validateRuntimeObservation(value, code) {
  exact(value, ['applicationContainerDigest', 'databaseContainerDigest', 'networkDigest', 'databaseReadinessDigest'], code);
  for (const item of Object.values(value)) requireDigest(item, code);
}

function validateCleanupProof(value, authority, code) {
  exact(value, ['state', 'resourceDigests', 'zeroResidueDigest'], code);
  requireValue(value.state === 'confirmed' && Array.isArray(value.resourceDigests) && value.resourceDigests.length === authority.cleanup.resources.length, code);
  for (const [index, row] of value.resourceDigests.entries()) {
    exact(row, ['kind', 'digest'], code); requireValue(row.kind === authority.cleanup.resources[index], code); requireDigest(row.digest, code);
  }
  requireDigest(value.zeroResidueDigest, code);
}

export function buildRunnerPrivateNetworkObservation({authority: authorityValue, evidenceArtifact, runtime, cleanup}) {
  const authority = validateRunnerPrivateNetworkAuthority(authorityValue);
  verifyEvidenceRunArtifact(evidenceArtifact);
  const artifact = evidenceArtifact;
  const code = 'runner-private-network.observation-invalid';
  validateRuntimeObservation(runtime, code); validateCleanupProof(cleanup, authority, code);
  requireValue(artifact.checks.length === 1 && artifact.checks[0].id === authority.application.authority.orderedChecks[0].id, code);
  const preimage = canonicalize({
    version: VERSION, format: OBSERVATION_FORMAT, authorityDigest: computeRunnerPrivateNetworkAuthorityDigest(authority),
    fullPlanDigest: authority.fullPlanDigest, evidenceArtifact, runtime, cleanup,
  });
  return canonicalize({...preimage, integrity: {algorithm: 'sha256', preimageFormat: `${OBSERVATION_FORMAT}-content`, digest: digestValue(preimage)}});
}

export function validateRunnerPrivateNetworkObservation(value, authorityValue) {
  const authority = validateRunnerPrivateNetworkAuthority(authorityValue);
  const code = 'runner-private-network.observation-invalid';
  try {
    exact(value, ['version', 'format', 'authorityDigest', 'fullPlanDigest', 'evidenceArtifact', 'runtime', 'cleanup', 'integrity'], code);
    requireValue(value.version === VERSION && value.format === OBSERVATION_FORMAT && value.authorityDigest === computeRunnerPrivateNetworkAuthorityDigest(authority) && value.fullPlanDigest === authority.fullPlanDigest, code);
    verifyEvidenceRunArtifact(value.evidenceArtifact); validateRuntimeObservation(value.runtime, code); validateCleanupProof(value.cleanup, authority, code);
    exact(value.integrity, ['algorithm', 'preimageFormat', 'digest'], code); requireDigest(value.integrity.digest, code);
    const {integrity, ...preimage} = value;
    requireValue(integrity.algorithm === 'sha256' && integrity.preimageFormat === `${OBSERVATION_FORMAT}-content` && digestValue(preimage) === integrity.digest, code);
    return canonicalize(value);
  } catch (error) { throw asProfileError(error, code); }
}

export function runnerPrivateNetworkSubject(authorityValue, observationValue) {
  const authority = validateRunnerPrivateNetworkAuthority(authorityValue);
  const observation = validateRunnerPrivateNetworkObservation(observationValue, authority);
  return canonicalize({
    version: VERSION, format: SUBJECT_FORMAT, authorityDigest: computeRunnerPrivateNetworkAuthorityDigest(authority),
    fullPlanDigest: authority.fullPlanDigest, evidenceArtifactDigest: observation.evidenceArtifact.integrity.digest,
    observationDigest: observation.integrity.digest, candidate: authority.application.authority.candidate,
    challenge: authority.challenge, runtimeTrustPolicy: authority.runtimeTrustPolicy,
  });
}

export function buildRunnerPrivateNetworkEnvelope({authority: authorityValue, observation: observationValue, attestation}) {
  const authority = validateRunnerPrivateNetworkAuthority(authorityValue);
  const observation = validateRunnerPrivateNetworkObservation(observationValue, authority);
  const preimage = canonicalize({version: VERSION, format: ENVELOPE_FORMAT, authority, observation, attestation});
  return canonicalize({...preimage, integrity: {algorithm: 'sha256', preimageFormat: `${ENVELOPE_FORMAT}-content`, digest: digestValue(preimage)}});
}

export function validateRunnerPrivateNetworkEnvelope(value) {
  const code = 'runner-private-network.envelope-invalid';
  try {
    exact(value, ['version', 'format', 'authority', 'observation', 'attestation', 'integrity'], code);
    requireValue(value.version === VERSION && value.format === ENVELOPE_FORMAT, code);
    const authority = validateRunnerPrivateNetworkAuthority(value.authority);
    validateRunnerPrivateNetworkObservation(value.observation, authority);
    exact(value.integrity, ['algorithm', 'preimageFormat', 'digest'], code); requireDigest(value.integrity.digest, code);
    const {integrity, ...preimage} = value;
    requireValue(integrity.algorithm === 'sha256' && integrity.preimageFormat === `${ENVELOPE_FORMAT}-content` && digestValue(preimage) === integrity.digest, code);
    return canonicalize(value);
  } catch (error) { throw asProfileError(error, code); }
}

export function canonicalRunnerPrivateNetworkTrustPolicy(value) {
  const code = 'runner-private-network.policy-invalid';
  exact(value, ['version', 'format', 'id', 'generation', 'keys'], code);
  requireValue(value.version === VERSION && value.format === POLICY_FORMAT && ID.test(value.id) && Number.isSafeInteger(value.generation) && value.generation > 0 && Array.isArray(value.keys) && value.keys.length > 0, code);
  const keys = value.keys.map((key) => {
    exact(key, ['keyId', 'algorithm', 'publicKey', 'roles', 'status'], code);
    requireValue(ID.test(key.keyId) && key.algorithm === 'ed25519' && key.status !== undefined && ['active', 'revoked'].includes(key.status) && Array.isArray(key.roles) && key.roles.length === 1 && key.roles[0] === ROLE, code);
    exact(key.publicKey, ['format', 'value'], code);
    requireValue(key.publicKey.format === 'spki-der-base64url' && typeof key.publicKey.value === 'string', code);
    return key;
  }).sort((a, b) => a.keyId.localeCompare(b.keyId));
  requireValue(new Set(keys.map(({keyId}) => keyId)).size === keys.length, code);
  return canonicalize({...value, keys});
}

export function computeRunnerPrivateNetworkTrustPolicyDigest(value) {
  return digestValue({version: VERSION, format: `${POLICY_FORMAT}-content`, policy: canonicalRunnerPrivateNetworkTrustPolicy(value)});
}

export {ROLE as RUNNER_PRIVATE_NETWORK_ROLE};
