/** @copyright Copyright (c) 2026 LindemannRock */
import {isAbsolute, resolve} from 'node:path';

import {canonicalize} from '@proof-carrying-workflows/kernel';
import {verifyEvidenceRunArtifact} from '@proof-carrying-workflows/evidence/verification';

import {
  AUTHORITY_CONTENT_FORMAT,
  AUTHORITY_FORMAT,
  CHALLENGE_PATTERN,
  CONTENT_ID_PATTERN,
  CREDENTIAL_NAME_PATTERN,
  DIGEST_PATTERN,
  ENVELOPE_CONTENT_FORMAT,
  ENVELOPE_FORMAT,
  ID_PATTERN,
  LIMITS,
  OBSERVATION_CONTENT_FORMAT,
  OBSERVATION_FORMAT,
  PLAN_FORMAT,
  RESOURCE_KINDS,
  SENTINEL_FORMAT,
  SNAPSHOT_PATTERN,
  SUBJECT_FORMAT,
  VERSION,
} from './constants.mjs';
import {digestBytes, digestValue} from './digests.mjs';
import {asExternalRuntimeError} from './errors.mjs';
import {
  canonicalEqual,
  isRecord,
  requireExactRecord,
  requireUniqueOrderedIds,
  requireValue,
} from './structure.mjs';

const CONTROL = /[\u0000-\u001f\u007f]/u;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/u;
const FORBIDDEN_PATH_COMPONENT = /(?:^|\/)(?:\.ssh|\.aws|\.gnupg|\.env(?:\.[^/]*)?|credentials?|secrets?|private[_-]?keys?)(?:\/|$)|(?:^|\/)[^/]+\.sock$/iu;
const FORBIDDEN_PRIVATE_PREFIX = /^(?:\/home|\/Users|\/root|\/run|\/var\/run|\/private\/run|\/private\/var\/run)(?:\/|$)/u;
const INPUT_KINDS = new Set(['candidate', 'shared-dependency', 'configuration']);
const MOUNT_KIND_BY_INPUT = Object.freeze({candidate: 'candidate', 'shared-dependency': 'dependency', configuration: 'configuration'});
const VERSION_TOKEN = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/u;

function boundedString(value, maximum = LIMITS.maxString, allowEmpty = false) {
  return typeof value === 'string' && value.length <= maximum && (allowEmpty || value.length > 0) && !CONTROL.test(value);
}

function canonicalAbsolutePath(value, code) {
  requireValue(
    boundedString(value) && isAbsolute(value) && value !== '/' && resolve(value) === value,
    code,
  );
  return value;
}

function privatePathAllowed(value, code) {
  canonicalAbsolutePath(value, code);
  requireValue(
    !FORBIDDEN_PRIVATE_PREFIX.test(value) && !FORBIDDEN_PATH_COMPONENT.test(value),
    code,
  );
  return value;
}

function id(value, code) {
  requireValue(typeof value === 'string' && ID_PATTERN.test(value), code);
  return value;
}

function digest(value, code) {
  requireValue(typeof value === 'string' && DIGEST_PATTERN.test(value), code);
  return value;
}

function snapshot(value, code) {
  requireValue(typeof value === 'string' && SNAPSHOT_PATTERN.test(value), code);
  return value;
}

function validateIdentity(value, code, {path = true} = {}) {
  requireExactRecord(value, path ? ['id', 'version', 'executablePath', 'contentDigest'] : ['id', 'version', 'endpoint', 'contentDigest'], code);
  id(value.id, code);
  requireValue(typeof value.version === 'string' && VERSION_TOKEN.test(value.version), code);
  if (path) canonicalAbsolutePath(value.executablePath, code);
  else requireValue(value.endpoint === 'local', code);
  digest(value.contentDigest, code);
  return canonicalize(value);
}

function validatePlatform(value, code) {
  requireExactRecord(value, ['os', 'architecture'], code);
  requireValue(value.os === 'linux' && (value.architecture === 'amd64' || value.architecture === 'arm64'), code);
  return canonicalize(value);
}

function validateSecurity(value, code) {
  requireExactRecord(value, ['user', 'noNewPrivileges', 'capabilities', 'devices', 'secrets', 'hostSocket'], code);
  requireValue(
    value.user === 'non-root' && value.noNewPrivileges === true && value.capabilities === 'drop-all' &&
    Array.isArray(value.devices) && value.devices.length === 0 &&
    Array.isArray(value.secrets) && value.secrets.length === 0 && value.hostSocket === false,
    code,
  );
  return canonicalize(value);
}

function validateNetwork(value, code) {
  requireExactRecord(value, ['mode', 'publishedPorts'], code);
  requireValue(value.mode === 'none' && Array.isArray(value.publishedPorts) && value.publishedPorts.length === 0, code);
  return canonicalize(value);
}

function validateResources(value, code) {
  requireExactRecord(value, ['cpuMillis', 'memoryBytes', 'pids', 'timeoutMilliseconds', 'outputBytes'], code);
  const limits = [
    ['cpuMillis', LIMITS.maxCpuMillis], ['memoryBytes', LIMITS.maxMemoryBytes],
    ['pids', LIMITS.maxPids], ['timeoutMilliseconds', LIMITS.maxTimeoutMilliseconds],
    ['outputBytes', LIMITS.maxOutputBytes],
  ];
  for (const [name, maximum] of limits) requireValue(Number.isSafeInteger(value[name]) && value[name] > 0 && value[name] <= maximum, code);
  return canonicalize(value);
}

function validateCleanup(value, code) {
  requireExactRecord(value, ['ownership', 'resourceKinds', 'zeroResidueRequired'], code);
  requireValue(
    value.ownership === 'runner-ephemeral-only' && value.zeroResidueRequired === true &&
    Array.isArray(value.resourceKinds) && value.resourceKinds.length > 0 &&
    value.resourceKinds.every((kind, index) => RESOURCE_KINDS.includes(kind) && value.resourceKinds.indexOf(kind) === index),
    code,
  );
  return canonicalize(value);
}

function validateCandidate(value, code) {
  requireExactRecord(value, ['baselineSnapshot', 'resultSnapshot'], code);
  snapshot(value.baselineSnapshot, code);
  snapshot(value.resultSnapshot, code);
  return canonicalize(value);
}

function validateToolchains(rows, code) {
  requireValue(Array.isArray(rows) && rows.length > 0 && rows.length <= LIMITS.maxInputs, code);
  const seen = new Set();
  return rows.map((row) => {
    requireExactRecord(row, ['id', 'contentDigest'], code);
    id(row.id, code);
    requireValue(!seen.has(row.id), code);
    seen.add(row.id);
    digest(row.contentDigest, code);
    return canonicalize(row);
  });
}

function validateInputs(rows, code, {withPath}) {
  requireValue(Array.isArray(rows) && rows.length > 0 && rows.length <= LIMITS.maxInputs, code);
  const seen = new Set();
  const seenSources = new Set();
  const normalized = rows.map((row) => {
    requireExactRecord(row, withPath
      ? ['id', 'kind', 'sourcePath', 'contentDigest']
      : ['id', 'kind', 'sourceDigest', 'contentDigest'], code);
    id(row.id, code);
    requireValue(!seen.has(row.id) && INPUT_KINDS.has(row.kind), code);
    seen.add(row.id);
    const source = withPath
      ? privatePathAllowed(row.sourcePath, code)
      : digest(row.sourceDigest, code);
    requireValue(!seenSources.has(source), code);
    seenSources.add(source);
    digest(row.contentDigest, code);
    return canonicalize(row);
  });
  requireValue(normalized.filter(({kind}) => kind === 'candidate').length === 1, code);
  return normalized;
}

function validateEnvironment(environment, code) {
  requireValue(isRecord(environment) && Object.keys(environment).length <= LIMITS.maxEnvironment, code);
  for (const [name, value] of Object.entries(environment)) {
    requireValue(ENV_NAME.test(name) && !CREDENTIAL_NAME_PATTERN.test(name) && boundedString(value, 8192, true), code);
  }
  return canonicalize(environment);
}

function validatePlanCheck(check, code) {
  requireExactRecord(check, ['id', 'executable', 'toolchainIds', 'arguments', 'environment', 'targetExit'], code);
  id(check.id, code);
  requireExactRecord(check.executable, ['path', 'contentDigest', 'invocation'], code);
  canonicalAbsolutePath(check.executable.path, code);
  digest(check.executable.contentDigest, code);
  requireExactRecord(check.executable.invocation, ['mode', 'interpreter'], code);
  requireValue(check.executable.invocation.mode === 'direct' || check.executable.invocation.mode === 'interpreter', code);
  if (check.executable.invocation.mode === 'direct') requireValue(check.executable.invocation.interpreter === null, code);
  else {
    requireExactRecord(check.executable.invocation.interpreter, ['toolchainId', 'path', 'contentDigest'], code);
    id(check.executable.invocation.interpreter.toolchainId, code);
    canonicalAbsolutePath(check.executable.invocation.interpreter.path, code);
    digest(check.executable.invocation.interpreter.contentDigest, code);
  }
  requireValue(Array.isArray(check.toolchainIds) && check.toolchainIds.length > 0, code);
  const toolIds = new Set();
  for (const toolchainId of check.toolchainIds) {
    id(toolchainId, code); requireValue(!toolIds.has(toolchainId), code); toolIds.add(toolchainId);
  }
  requireValue(Array.isArray(check.arguments) && check.arguments.length <= LIMITS.maxArguments && check.arguments.every((value) => boundedString(value, LIMITS.maxString, true)), code);
  validateEnvironment(check.environment, code);
  requireValue(check.targetExit === 0, code);
  return canonicalize(check);
}

function validatePlanMount(mount, code) {
  requireExactRecord(mount, ['id', 'kind', 'inputId', 'sourcePath', 'targetPath', 'readOnly', 'contentDigest'], code);
  id(mount.id, code);
  id(mount.inputId, code);
  requireValue(['candidate', 'dependency', 'configuration'].includes(mount.kind) && mount.readOnly === true, code);
  privatePathAllowed(mount.sourcePath, code);
  privatePathAllowed(mount.targetPath, code);
  digest(mount.contentDigest, code);
  return canonicalize(mount);
}

function validatePlanRelationships(plan, code) {
  const tools = new Map(plan.toolchain.map((tool) => [tool.id, tool]));
  for (const check of plan.checks) {
    requireValue(check.toolchainIds.every((toolId) => tools.has(toolId)), code);
    const interpreter = check.executable.invocation.interpreter;
    if (interpreter !== null) {
      const tool = tools.get(interpreter.toolchainId);
      requireValue(
        check.toolchainIds.includes(interpreter.toolchainId) &&
        tool?.contentDigest === interpreter.contentDigest,
        code,
      );
    }
  }
  const inputs = new Map(plan.inputs.map((input) => [input.id, input]));
  const mounted = new Set();
  const targets = new Set();
  for (const mount of plan.mounts) {
    const input = inputs.get(mount.inputId);
    requireValue(
      input !== undefined && !mounted.has(input.id) && !targets.has(mount.targetPath) &&
      mount.kind === MOUNT_KIND_BY_INPUT[input.kind] &&
      mount.sourcePath === input.sourcePath && mount.contentDigest === input.contentDigest,
      code,
    );
    mounted.add(input.id);
    targets.add(mount.targetPath);
  }
  requireValue(mounted.size === inputs.size, code);
}

export function validateExternalRuntimePlan(plan) {
  const code = 'external-runtime.plan-invalid';
  try {
    requireExactRecord(plan, [
      'version', 'format', 'id', 'challenge', 'adapter', 'launcher', 'engine',
      'platform', 'image', 'candidate', 'checks', 'toolchain', 'inputs', 'mounts',
      'network', 'security', 'resources', 'cleanup',
    ], code);
    requireValue(plan.version === VERSION && plan.format === PLAN_FORMAT && ID_PATTERN.test(plan.id) && CHALLENGE_PATTERN.test(plan.challenge), code);
    validateIdentity(plan.adapter, code);
    validateIdentity(plan.launcher, code);
    validateIdentity(plan.engine, code, {path: false});
    validatePlatform(plan.platform, code);
    requireExactRecord(plan.image, ['contentId'], code);
    requireValue(CONTENT_ID_PATTERN.test(plan.image.contentId), code);
    validateCandidate(plan.candidate, code);
    requireValue(Array.isArray(plan.checks) && plan.checks.length > 0 && plan.checks.length <= LIMITS.maxChecks, code);
    requireUniqueOrderedIds(plan.checks, (check) => validatePlanCheck(check, code), code);
    validateToolchains(plan.toolchain, code);
    validateInputs(plan.inputs, code, {withPath: true});
    requireValue(Array.isArray(plan.mounts) && plan.mounts.length > 0 && plan.mounts.length <= LIMITS.maxMounts, code);
    requireUniqueOrderedIds(plan.mounts, (mount) => validatePlanMount(mount, code), code);
    requireValue(plan.mounts.some(({kind}) => kind === 'candidate'), code);
    validatePlanRelationships(plan, code);
    validateNetwork(plan.network, code);
    validateSecurity(plan.security, code);
    validateResources(plan.resources, code);
    validateCleanup(plan.cleanup, code);
    return canonicalize(plan);
  } catch (error) {
    throw asExternalRuntimeError(error, code);
  }
}

export function computeExternalRuntimePlanDigest(plan) {
  return digestValue(validateExternalRuntimePlan(plan));
}

function checkDefinitionDigest(check) {
  return digestValue({
    version: VERSION,
    format: 'proof-carrying-workflows.external-runtime-command-definition',
    id: check.id,
    executable: check.executable,
    toolchainIds: check.toolchainIds,
    arguments: check.arguments,
    environment: check.environment,
    targetExit: check.targetExit,
  });
}

function runtimeCommitmentsFromPlan(plan) {
  return canonicalize({
    adapter: {id: plan.adapter.id, version: plan.adapter.version, contentDigest: plan.adapter.contentDigest},
    launcher: {id: plan.launcher.id, version: plan.launcher.version, contentDigest: plan.launcher.contentDigest},
    engine: plan.engine,
    platform: plan.platform,
    image: plan.image,
    toolchain: plan.toolchain,
    inputs: plan.inputs.map(({id: rowId, kind, sourcePath, contentDigest}) => ({
      id: rowId,
      kind,
      sourceDigest: digestValue({path: sourcePath}),
      contentDigest,
    })),
    mounts: plan.mounts.map((mount) => ({
      id: mount.id,
      kind: mount.kind,
      inputId: mount.inputId,
      sourceDigest: digestValue({path: mount.sourcePath}),
      targetDigest: digestValue({path: mount.targetPath}),
      readOnly: mount.readOnly,
      contentDigest: mount.contentDigest,
    })),
    environment: plan.checks.map((check) => ({
      checkId: check.id,
      entries: Object.entries(check.environment).map(([name, value]) => ({nameDigest: digestValue({name}), valueDigest: digestValue({value})})),
    })),
    network: plan.network,
    security: plan.security,
    resources: plan.resources,
    cleanup: plan.cleanup,
  });
}

export function deriveExternalRuntimeAuthority(plan, runtimeTrustPolicy) {
  const normalized = validateExternalRuntimePlan(plan);
  const code = 'external-runtime.authority-invalid';
  try {
    requireExactRecord(runtimeTrustPolicy, ['id', 'generation', 'digest'], code);
    id(runtimeTrustPolicy.id, code);
    requireValue(Number.isSafeInteger(runtimeTrustPolicy.generation) && runtimeTrustPolicy.generation > 0, code);
    digest(runtimeTrustPolicy.digest, code);
    return canonicalize({
      version: VERSION,
      format: AUTHORITY_FORMAT,
      id: normalized.id,
      fullPlanDigest: computeExternalRuntimePlanDigest(normalized),
      challenge: normalized.challenge,
      candidate: normalized.candidate,
      orderedChecks: normalized.checks.map((check) => ({
        id: check.id,
        commandDefinitionDigest: checkDefinitionDigest(check),
        targetExit: check.targetExit,
        toolchainIds: check.toolchainIds,
        executable: {
          contentDigest: check.executable.contentDigest,
          mode: check.executable.invocation.mode,
          interpreter: check.executable.invocation.interpreter === null ? null : {
            toolchainId: check.executable.invocation.interpreter.toolchainId,
            contentDigest: check.executable.invocation.interpreter.contentDigest,
          },
        },
      })),
      runtime: runtimeCommitmentsFromPlan(normalized),
      runtimeTrustPolicy,
    });
  } catch (error) {
    throw asExternalRuntimeError(error, code);
  }
}

function validateAuthorityCheck(check, code) {
  requireExactRecord(check, ['id', 'commandDefinitionDigest', 'targetExit', 'toolchainIds', 'executable'], code);
  id(check.id, code);
  digest(check.commandDefinitionDigest, code);
  requireValue(check.targetExit === 0, code);
  requireValue(Array.isArray(check.toolchainIds) && check.toolchainIds.length > 0, code);
  const toolIds = new Set();
  for (const toolchainId of check.toolchainIds) {
    id(toolchainId, code); requireValue(!toolIds.has(toolchainId), code); toolIds.add(toolchainId);
  }
  requireExactRecord(check.executable, ['contentDigest', 'mode', 'interpreter'], code);
  digest(check.executable.contentDigest, code);
  requireValue(check.executable.mode === 'direct' || check.executable.mode === 'interpreter', code);
  if (check.executable.mode === 'direct') requireValue(check.executable.interpreter === null, code);
  else {
    requireExactRecord(check.executable.interpreter, ['toolchainId', 'contentDigest'], code);
    id(check.executable.interpreter.toolchainId, code); digest(check.executable.interpreter.contentDigest, code);
  }
  return canonicalize(check);
}

function validateRuntimeCommitments(runtime, code) {
  requireExactRecord(runtime, ['adapter', 'launcher', 'engine', 'platform', 'image', 'toolchain', 'inputs', 'mounts', 'environment', 'network', 'security', 'resources', 'cleanup'], code);
  for (const key of ['adapter', 'launcher']) {
    requireExactRecord(runtime[key], ['id', 'version', 'contentDigest'], code);
    id(runtime[key].id, code); requireValue(typeof runtime[key].version === 'string' && VERSION_TOKEN.test(runtime[key].version), code); digest(runtime[key].contentDigest, code);
  }
  validateIdentity(runtime.engine, code, {path: false});
  validatePlatform(runtime.platform, code);
  requireExactRecord(runtime.image, ['contentId'], code); requireValue(CONTENT_ID_PATTERN.test(runtime.image.contentId), code);
  validateToolchains(runtime.toolchain, code);
  validateInputs(runtime.inputs, code, {withPath: false});
  requireValue(Array.isArray(runtime.mounts) && runtime.mounts.length > 0 && runtime.mounts.length <= LIMITS.maxMounts, code);
  requireUniqueOrderedIds(runtime.mounts, (mount) => {
    requireExactRecord(mount, ['id', 'kind', 'inputId', 'sourceDigest', 'targetDigest', 'readOnly', 'contentDigest'], code);
    id(mount.id, code); id(mount.inputId, code); requireValue(['candidate', 'dependency', 'configuration'].includes(mount.kind) && mount.readOnly === true, code);
    digest(mount.sourceDigest, code); digest(mount.targetDigest, code); digest(mount.contentDigest, code); return canonicalize(mount);
  }, code);
  requireValue(runtime.mounts.some(({kind}) => kind === 'candidate'), code);
  requireValue(Array.isArray(runtime.environment), code);
  const checkIds = new Set();
  for (const row of runtime.environment) {
    requireExactRecord(row, ['checkId', 'entries'], code); id(row.checkId, code); requireValue(!checkIds.has(row.checkId), code); checkIds.add(row.checkId);
    requireValue(Array.isArray(row.entries) && row.entries.length <= LIMITS.maxEnvironment, code);
    const names = new Set();
    for (const entry of row.entries) {
      requireExactRecord(entry, ['nameDigest', 'valueDigest'], code);
      digest(entry.nameDigest, code); digest(entry.valueDigest, code);
      requireValue(!names.has(entry.nameDigest), code); names.add(entry.nameDigest);
    }
  }
  validateNetwork(runtime.network, code); validateSecurity(runtime.security, code); validateResources(runtime.resources, code); validateCleanup(runtime.cleanup, code);
  return canonicalize(runtime);
}

function validateAuthorityRelationships(authority, code) {
  const tools = new Map(authority.runtime.toolchain.map((tool) => [tool.id, tool]));
  for (const check of authority.orderedChecks) {
    requireValue(check.toolchainIds.every((toolId) => tools.has(toolId)), code);
    const interpreter = check.executable.interpreter;
    if (interpreter !== null) {
      requireValue(
        check.toolchainIds.includes(interpreter.toolchainId) &&
        tools.get(interpreter.toolchainId)?.contentDigest === interpreter.contentDigest,
        code,
      );
    }
  }
  const inputs = new Map(authority.runtime.inputs.map((input) => [input.id, input]));
  const mounted = new Set();
  const targets = new Set();
  for (const mount of authority.runtime.mounts) {
    const input = inputs.get(mount.inputId);
    requireValue(
      input !== undefined && !mounted.has(input.id) && !targets.has(mount.targetDigest) &&
      mount.kind === MOUNT_KIND_BY_INPUT[input.kind] &&
      mount.sourceDigest === input.sourceDigest && mount.contentDigest === input.contentDigest,
      code,
    );
    mounted.add(input.id);
    targets.add(mount.targetDigest);
  }
  requireValue(mounted.size === inputs.size, code);
}

function normalizeAuthorityShape(authority, code = 'external-runtime.authority-invalid') {
    requireExactRecord(authority, ['version', 'format', 'id', 'fullPlanDigest', 'challenge', 'candidate', 'orderedChecks', 'runtime', 'runtimeTrustPolicy'], code);
    requireValue(authority.version === VERSION && authority.format === AUTHORITY_FORMAT, code);
    id(authority.id, code); digest(authority.fullPlanDigest, code);
    requireValue(CHALLENGE_PATTERN.test(authority.challenge), code); validateCandidate(authority.candidate, code);
    requireValue(Array.isArray(authority.orderedChecks) && authority.orderedChecks.length > 0 && authority.orderedChecks.length <= LIMITS.maxChecks, code);
    requireUniqueOrderedIds(authority.orderedChecks, (check) => validateAuthorityCheck(check, code), code);
    validateRuntimeCommitments(authority.runtime, code);
    validateAuthorityRelationships(authority, code);
    requireValue(
      authority.runtime.environment.length === authority.orderedChecks.length &&
      authority.runtime.environment.every((row, index) => row.checkId === authority.orderedChecks[index].id),
      code,
    );
    requireExactRecord(authority.runtimeTrustPolicy, ['id', 'generation', 'digest'], code);
    id(authority.runtimeTrustPolicy.id, code); requireValue(Number.isSafeInteger(authority.runtimeTrustPolicy.generation) && authority.runtimeTrustPolicy.generation > 0, code);
    digest(authority.runtimeTrustPolicy.digest, code);
    return canonicalize(authority);
}

export function validateExternalRuntimeAuthority(authority, anchors) {
  const code = 'external-runtime.authority-invalid';
  try {
    requireExactRecord(anchors, ['expectedAuthorityDigest', 'expectedPlanDigest', 'expectedRuntimeTrustPolicyDigest'], 'external-runtime.anchor-invalid');
    digest(anchors.expectedAuthorityDigest, 'external-runtime.anchor-invalid');
    digest(anchors.expectedPlanDigest, 'external-runtime.anchor-invalid');
    digest(anchors.expectedRuntimeTrustPolicyDigest, 'external-runtime.anchor-invalid');
    const normalized = normalizeAuthorityShape(authority, code);
    requireValue(normalized.fullPlanDigest === anchors.expectedPlanDigest, 'external-runtime.plan-anchor-mismatch');
    requireValue(authority.runtimeTrustPolicy.digest === anchors.expectedRuntimeTrustPolicyDigest, 'external-runtime.policy-anchor-mismatch');
    requireValue(authorityDigest(normalized) === anchors.expectedAuthorityDigest, 'external-runtime.authority-anchor-mismatch');
    return normalized;
  } catch (error) {
    throw asExternalRuntimeError(error, code);
  }
}

function authorityDigest(authority) {
  return digestValue({version: VERSION, format: AUTHORITY_CONTENT_FORMAT, authority});
}

export function computeExternalRuntimeAuthorityDigest(authority) {
  try {
    return authorityDigest(normalizeAuthorityShape(authority));
  } catch (error) {
    throw asExternalRuntimeError(error, 'external-runtime.authority-invalid');
  }
}

export function validatePlanAgainstAuthority(plan, authority, anchors) {
  const normalizedPlan = validateExternalRuntimePlan(plan);
  const normalizedAuthority = validateExternalRuntimeAuthority(authority, anchors);
  requireValue(computeExternalRuntimePlanDigest(normalizedPlan) === normalizedAuthority.fullPlanDigest, 'external-runtime.plan-anchor-mismatch');
  requireValue(canonicalEqual(deriveExternalRuntimeAuthority(normalizedPlan, normalizedAuthority.runtimeTrustPolicy), normalizedAuthority), 'external-runtime.plan-authority-mismatch');
  return {plan: normalizedPlan, authority: normalizedAuthority};
}

export function createSentinel(authorityCheck, challenge, exitCode) {
  const value = canonicalize({
    version: VERSION,
    format: SENTINEL_FORMAT,
    challenge,
    checkId: authorityCheck.id,
    commandDefinitionDigest: authorityCheck.commandDefinitionDigest,
    targetExit: authorityCheck.targetExit,
    exitCode,
  });
  validateSentinel(value, authorityCheck, challenge);
  return value;
}

export function validateSentinel(value, authorityCheck, challenge) {
  const code = 'external-runtime.sentinel-invalid';
  requireExactRecord(value, ['version', 'format', 'challenge', 'checkId', 'commandDefinitionDigest', 'targetExit', 'exitCode'], code);
  requireValue(value.version === VERSION && value.format === SENTINEL_FORMAT && value.challenge === challenge && value.checkId === authorityCheck.id && value.commandDefinitionDigest === authorityCheck.commandDefinitionDigest && value.targetExit === authorityCheck.targetExit, code);
  requireValue(Number.isSafeInteger(value.exitCode) && value.exitCode >= 0 && value.exitCode <= 255, code);
  return canonicalize(value);
}

function validateOutput(value, code) {
  requireExactRecord(value, ['byteCount', 'digest'], code);
  requireValue(Number.isSafeInteger(value.byteCount) && value.byteCount >= 0, code); digest(value.digest, code); return canonicalize(value);
}

function validateObservationCheck(check, authorityCheck, challenge, code) {
  requireExactRecord(check, ['id', 'commandDefinitionDigest', 'targetExit', 'classification', 'exitCode', 'stdout', 'stderr', 'sentinelDigest'], code);
  requireValue(check.id === authorityCheck.id && check.commandDefinitionDigest === authorityCheck.commandDefinitionDigest && check.targetExit === authorityCheck.targetExit, code);
  requireValue((check.classification === 'pass' || check.classification === 'fail') && Number.isSafeInteger(check.exitCode) && check.exitCode >= 0 && check.exitCode <= 255, code);
  requireValue((check.classification === 'pass') === (check.exitCode === check.targetExit), code);
  validateOutput(check.stdout, code); validateOutput(check.stderr, code); digest(check.sentinelDigest, code);
  requireValue(check.sentinelDigest === digestValue(createSentinel(authorityCheck, challenge, check.exitCode)), 'external-runtime.sentinel-invalid');
  return canonicalize(check);
}

function validateJournalProof(value, code, challenge) {
  requireExactRecord(value, ['headDigest', 'eventCount', 'resourceSummary'], code);
  digest(value.headDigest, code); requireValue(Number.isSafeInteger(value.eventCount) && value.eventCount > 0, code);
  requireExactRecord(value.resourceSummary, ['digest', 'resources'], code);
  digest(value.resourceSummary.digest, code);
  requireValue(Array.isArray(value.resourceSummary.resources), code);
  const seen = new Set();
  for (const resource of value.resourceSummary.resources) {
    requireExactRecord(resource, ['resourceIdDigest', 'kind', 'ownershipLabelDigest', 'finalState'], code);
    digest(resource.resourceIdDigest, code); digest(resource.ownershipLabelDigest, code);
    requireValue(
      RESOURCE_KINDS.includes(resource.kind) && resource.finalState === 'removed' &&
      !seen.has(resource.resourceIdDigest) &&
      (challenge === undefined || resource.ownershipLabelDigest === digestValue({ownershipLabel: `pcw-external-runtime:${challenge}`})),
      code,
    );
    seen.add(resource.resourceIdDigest);
  }
  if (challenge !== undefined) {
    requireValue(
      value.resourceSummary.digest === digestValue({
        version: VERSION,
        challenge,
        eventCount: value.eventCount,
        resources: value.resourceSummary.resources,
      }),
      'external-runtime.journal-proof-invalid',
    );
  }
  return canonicalize(value);
}

function requireJournalAuthorityMatch(journalProof, authority, code) {
  const observedKinds = journalProof.resourceSummary.resources.map(({kind}) => kind).sort();
  const authorizedKinds = [...authority.runtime.cleanup.resourceKinds].sort();
  requireValue(canonicalEqual(observedKinds, authorizedKinds), 'external-runtime.cleanup-invalid');
  requireValue(journalProof.resourceSummary.resources.length === authority.runtime.cleanup.resourceKinds.length, code);
}

function validateCleanupObservation(value, challenge, code) {
  requireExactRecord(value, ['state', 'inventory'], code); requireValue(value.state === 'confirmed', code);
  requireExactRecord(value.inventory, ['count', 'digest'], code); requireValue(value.inventory.count === 0, code); digest(value.inventory.digest, code);
  requireValue(value.inventory.digest === zeroResidueDigest(challenge), 'external-runtime.cleanup-invalid'); return canonicalize(value);
}

export function zeroResidueDigest(challenge) {
  requireValue(CHALLENGE_PATTERN.test(challenge), 'external-runtime.challenge-invalid');
  return digestValue({version: VERSION, challenge, ownedResources: []});
}

export function buildExternalRuntimeObservation(authority, result) {
  const code = 'external-runtime.observation-invalid';
  try {
    requireExactRecord(result, ['candidate', 'runtime', 'checks', 'ownedResourceJournal', 'cleanup'], code);
    const checks = authority.orderedChecks.map((authorityCheck, index) => {
      const check = result.checks[index];
      requireValue(check !== undefined, code);
      requireExactRecord(check, ['id', 'exitCode', 'stdoutBytes', 'stderrBytes', 'sentinel'], code);
      const sentinel = validateSentinel(check.sentinel, authorityCheck, authority.challenge);
      requireValue(sentinel.exitCode === check.exitCode, 'external-runtime.sentinel-invalid');
      const normalized = canonicalize({
        id: check.id,
        commandDefinitionDigest: authorityCheck.commandDefinitionDigest,
        targetExit: authorityCheck.targetExit,
        classification: check.exitCode === authorityCheck.targetExit ? 'pass' : 'fail',
        exitCode: check.exitCode,
        stdout: {byteCount: check.stdoutBytes.length, digest: digestBytes(check.stdoutBytes)},
        stderr: {byteCount: check.stderrBytes.length, digest: digestBytes(check.stderrBytes)},
        sentinelDigest: digestValue(sentinel),
      });
      requireValue(normalized.stdout.byteCount + normalized.stderr.byteCount <= authority.runtime.resources.outputBytes, 'external-runtime.output-overflow');
      return normalized;
    });
    requireValue(result.checks.length === checks.length, code);
    requireValue(
      checks.reduce((total, check) => total + check.stdout.byteCount + check.stderr.byteCount, 0) <= authority.runtime.resources.outputBytes,
      'external-runtime.output-overflow',
    );
    const candidate = validateCandidate(result.candidate, code);
    const runtime = validateRuntimeCommitments(result.runtime, code);
    requireValue(canonicalEqual(candidate, authority.candidate), 'external-runtime.candidate-drift');
    requireValue(canonicalEqual(runtime, authority.runtime), 'external-runtime.runtime-drift');
    const journalProof = validateJournalProof(result.ownedResourceJournal, code, authority.challenge);
    requireJournalAuthorityMatch(journalProof, authority, code);
    const preimage = canonicalize({
      version: VERSION,
      format: OBSERVATION_FORMAT,
      authorityDigest: computeExternalRuntimeAuthorityDigest(authority),
      fullPlanDigest: authority.fullPlanDigest,
      challenge: authority.challenge,
      candidate,
      runtime,
      checks,
      ownedResourceJournal: journalProof,
      cleanup: validateCleanupObservation(result.cleanup, authority.challenge, code),
    });
    return canonicalize({...preimage, integrity: {algorithm: 'sha256', preimageFormat: OBSERVATION_CONTENT_FORMAT, digest: digestValue(preimage)}});
  } catch (error) {
    throw asExternalRuntimeError(error, code);
  }
}

/**
 * Build the v2 observation from an already strictly verified v1 artifact.
 * The artifact, rather than adapter-provided raw output, is authoritative for
 * candidate endpoints, result classification, exit status, and output hashes.
 */
export function buildExternalRuntimeObservationFromEvidence(authority, result) {
  const code = 'external-runtime.observation-invalid';
  try {
    requireExactRecord(result, ['evidenceArtifact', 'runtime', 'sentinels', 'ownedResourceJournal', 'cleanup'], code);
    verifyEvidenceRunArtifact(result.evidenceArtifact);
    requireValue(Array.isArray(result.sentinels) && result.sentinels.length === authority.orderedChecks.length, code);
    requireValue(result.evidenceArtifact.checks.length === authority.orderedChecks.length, code);
    const checks = authority.orderedChecks.map((authorityCheck, index) => {
      const evidenceCheck = result.evidenceArtifact.checks[index];
      requireValue(evidenceCheck.id === authorityCheck.id, 'external-runtime.result-mismatch');
      const sentinel = validateSentinel(result.sentinels[index], authorityCheck, authority.challenge);
      requireValue(sentinel.exitCode === evidenceCheck.exitCode, 'external-runtime.sentinel-invalid');
      requireValue(
        evidenceCheck.classification === (evidenceCheck.exitCode === authorityCheck.targetExit ? 'pass' : 'fail'),
        'external-runtime.result-mismatch',
      );
      return canonicalize({
        id: evidenceCheck.id,
        commandDefinitionDigest: authorityCheck.commandDefinitionDigest,
        targetExit: authorityCheck.targetExit,
        classification: evidenceCheck.classification,
        exitCode: evidenceCheck.exitCode,
        stdout: evidenceCheck.stdout,
        stderr: evidenceCheck.stderr,
        sentinelDigest: digestValue(sentinel),
      });
    });
    requireValue(
      checks.reduce((total, check) => total + check.stdout.byteCount + check.stderr.byteCount, 0) <= authority.runtime.resources.outputBytes,
      'external-runtime.output-overflow',
    );
    const candidate = validateCandidate({
      baselineSnapshot: result.evidenceArtifact.candidate.repositoryState.baselineSnapshot,
      resultSnapshot: result.evidenceArtifact.candidate.repositoryState.resultSnapshot,
    }, code);
    const runtime = validateRuntimeCommitments(result.runtime, code);
    requireValue(canonicalEqual(candidate, authority.candidate), 'external-runtime.candidate-drift');
    requireValue(canonicalEqual(runtime, authority.runtime), 'external-runtime.runtime-drift');
    const journalProof = validateJournalProof(result.ownedResourceJournal, code, authority.challenge);
    requireJournalAuthorityMatch(journalProof, authority, code);
    const preimage = canonicalize({
      version: VERSION,
      format: OBSERVATION_FORMAT,
      authorityDigest: computeExternalRuntimeAuthorityDigest(authority),
      fullPlanDigest: authority.fullPlanDigest,
      challenge: authority.challenge,
      candidate,
      runtime,
      checks,
      ownedResourceJournal: journalProof,
      cleanup: validateCleanupObservation(result.cleanup, authority.challenge, code),
    });
    return canonicalize({...preimage, integrity: {algorithm: 'sha256', preimageFormat: OBSERVATION_CONTENT_FORMAT, digest: digestValue(preimage)}});
  } catch (error) {
    throw asExternalRuntimeError(error, code);
  }
}

export function validateExternalRuntimeObservation(observation, authority) {
  const code = 'external-runtime.observation-invalid';
  try {
    requireExactRecord(observation, ['version', 'format', 'authorityDigest', 'fullPlanDigest', 'challenge', 'candidate', 'runtime', 'checks', 'ownedResourceJournal', 'cleanup', 'integrity'], code);
    requireValue(observation.version === VERSION && observation.format === OBSERVATION_FORMAT && observation.authorityDigest === computeExternalRuntimeAuthorityDigest(authority) && observation.fullPlanDigest === authority.fullPlanDigest && observation.challenge === authority.challenge, code);
    validateCandidate(observation.candidate, code); requireValue(canonicalEqual(observation.candidate, authority.candidate), 'external-runtime.candidate-drift');
    validateRuntimeCommitments(observation.runtime, code); requireValue(canonicalEqual(observation.runtime, authority.runtime), 'external-runtime.runtime-drift');
    requireValue(Array.isArray(observation.checks) && observation.checks.length === authority.orderedChecks.length, code);
    observation.checks.forEach((check, index) => {
      validateObservationCheck(check, authority.orderedChecks[index], authority.challenge, code);
      requireValue(check.stdout.byteCount + check.stderr.byteCount <= authority.runtime.resources.outputBytes, 'external-runtime.output-overflow');
    });
    requireValue(
      observation.checks.reduce((total, check) => total + check.stdout.byteCount + check.stderr.byteCount, 0) <= authority.runtime.resources.outputBytes,
      'external-runtime.output-overflow',
    );
    const journalProof = validateJournalProof(observation.ownedResourceJournal, code, authority.challenge);
    requireJournalAuthorityMatch(journalProof, authority, code);
    validateCleanupObservation(observation.cleanup, authority.challenge, code);
    requireExactRecord(observation.integrity, ['algorithm', 'preimageFormat', 'digest'], code);
    requireValue(observation.integrity.algorithm === 'sha256' && observation.integrity.preimageFormat === OBSERVATION_CONTENT_FORMAT && DIGEST_PATTERN.test(observation.integrity.digest), code);
    const {integrity, ...preimage} = observation;
    requireValue(digestValue(preimage) === integrity.digest, 'external-runtime.observation-integrity-mismatch');
    return canonicalize(observation);
  } catch (error) {
    throw asExternalRuntimeError(error, code);
  }
}

export function externalRuntimeSubject({authority, observation, evidenceArtifactDigest, evidenceRecordSetDigest}) {
  return canonicalize({
    version: VERSION, format: SUBJECT_FORMAT,
    authorityDigest: computeExternalRuntimeAuthorityDigest(authority),
    fullPlanDigest: authority.fullPlanDigest,
    evidenceArtifactDigest,
    observationDigest: observation.integrity.digest,
    candidate: authority.candidate,
    evidenceRecordSetDigest,
    challenge: authority.challenge,
    runtimeTrustPolicy: authority.runtimeTrustPolicy,
  });
}

export function buildExternalRuntimeEnvelope({evidenceArtifact, observation, attestation}) {
  const preimage = canonicalize({version: VERSION, format: ENVELOPE_FORMAT, evidenceArtifact, observation, attestation});
  return canonicalize({...preimage, integrity: {algorithm: 'sha256', preimageFormat: ENVELOPE_CONTENT_FORMAT, digest: digestValue(preimage)}});
}

export function validateEnvelopeIntegrity(envelope) {
  const code = 'external-runtime.envelope-invalid';
  requireExactRecord(envelope, ['version', 'format', 'evidenceArtifact', 'observation', 'attestation', 'integrity'], code);
  requireValue(envelope.version === VERSION && envelope.format === ENVELOPE_FORMAT, code);
  requireExactRecord(envelope.integrity, ['algorithm', 'preimageFormat', 'digest'], code);
  requireValue(envelope.integrity.algorithm === 'sha256' && envelope.integrity.preimageFormat === ENVELOPE_CONTENT_FORMAT && DIGEST_PATTERN.test(envelope.integrity.digest), code);
  const {integrity, ...preimage} = envelope;
  requireValue(digestValue(preimage) === integrity.digest, 'external-runtime.envelope-integrity-mismatch');
  return canonicalize(envelope);
}
