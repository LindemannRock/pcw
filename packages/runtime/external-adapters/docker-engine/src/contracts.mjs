/** @copyright Copyright (c) 2026 LindemannRock */
import {isAbsolute, resolve} from 'node:path';

import {canonicalize} from '@proof-carrying-workflows/kernel';
import {validateExternalRuntimePlan} from '@proof-carrying-workflows/external-runtime/contracts';

import {digestValue} from './digests.mjs';
import {DockerEngineAdapterError} from './errors.mjs';

const DIGEST = /^sha256:[0-9a-f]{64}$/u;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/u;
const CHALLENGE = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/u;
const ENDPOINT = /^unix:\/\/(?:\/[A-Za-z0-9._-]+)+\.sock$/u;
const CONTROL = /[\u0000-\u001f\u007f]/u;

function fail(code = 'docker-engine.contract-invalid') { throw new DockerEngineAdapterError(code); }
function exact(value, keys) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) ||
    Object.keys(value).sort().join('\0') !== [...keys].sort().join('\0')) fail();
}
function absolute(value) {
  if (typeof value !== 'string' || !isAbsolute(value) || value === '/' || resolve(value) !== value || CONTROL.test(value)) fail();
  return value;
}

export function dockerOwnership(challenge) {
  if (typeof challenge !== 'string' || !CHALLENGE.test(challenge)) fail();
  const suffix = digestValue({challenge}).slice('sha256:'.length, 'sha256:'.length + 24);
  return canonicalize({
    label: `pcw.external-runtime.challenge=${challenge}`,
    ownershipLabel: `pcw-external-runtime:${challenge}`,
    containerName: `pcw-${suffix}`,
  });
}

export function validateGuestToolManifest(manifest) {
  exact(manifest, ['version', 'format', 'imageContentId', 'tools', 'integrity']);
  if (manifest.version !== '1' || manifest.format !== 'proof-carrying-workflows.docker-guest-tool-manifest' || !DIGEST.test(manifest.imageContentId)) fail();
  if (!Array.isArray(manifest.tools) || manifest.tools.length === 0) fail();
  const ids = new Set();
  for (const tool of manifest.tools) {
    exact(tool, ['id', 'path', 'contentDigest']);
    if (!TOKEN.test(tool.id) || ids.has(tool.id) || !DIGEST.test(tool.contentDigest)) fail();
    absolute(tool.path); ids.add(tool.id);
  }
  exact(manifest.integrity, ['algorithm', 'digest', 'preimageFormat']);
  const {integrity, ...preimage} = manifest;
  if (integrity.algorithm !== 'sha256' || integrity.preimageFormat !== 'proof-carrying-workflows.docker-guest-tool-manifest-content' ||
    integrity.digest !== digestValue(preimage)) fail('docker-engine.guest-tools-invalid');
  return canonicalize(manifest);
}

export function validateDockerAdapterConfiguration(configuration) {
  exact(configuration, ['version', 'endpoint', 'cacheDirectory', 'configRoot', 'repositoryPath', 'baselineRevision', 'uid', 'gid', 'guestToolManifest']);
  if (configuration.version !== '1' || !ENDPOINT.test(configuration.endpoint) || configuration.endpoint.includes('..')) fail();
  absolute(configuration.cacheDirectory); absolute(configuration.configRoot); absolute(configuration.repositoryPath);
  if (!TOKEN.test(configuration.baselineRevision) || !Number.isSafeInteger(configuration.uid) || configuration.uid <= 0 ||
    !Number.isSafeInteger(configuration.gid) || configuration.gid <= 0) fail();
  validateGuestToolManifest(configuration.guestToolManifest);
  return canonicalize(configuration);
}

function requireDockerPlan(plan, configuration) {
  const normalized = validateExternalRuntimePlan(plan);
  if (normalized.checks.length !== 1 || normalized.cleanup.resourceKinds.join(',') !== 'temp-config,container' ||
    normalized.inputs.filter(({kind}) => kind === 'candidate').length !== 1 ||
    normalized.network.mode !== 'none' || normalized.security.user !== 'non-root' ||
    normalized.security.noNewPrivileges !== true || normalized.security.capabilities !== 'drop-all' ||
    normalized.security.hostSocket !== false || normalized.security.devices.length !== 0 || normalized.security.secrets.length !== 0 ||
    normalized.image.contentId !== configuration.guestToolManifest.imageContentId) fail('docker-engine.plan-unsupported');
  if (normalized.mounts.some(({sourcePath, targetPath}) => sourcePath.includes(',') || targetPath.includes(','))) fail('docker-engine.plan-unsupported');
  const manifestTools = new Map(configuration.guestToolManifest.tools.map((tool) => [tool.id, tool]));
  if (normalized.toolchain.length !== manifestTools.size || normalized.toolchain.some((tool) => manifestTools.get(tool.id)?.contentDigest !== tool.contentDigest)) fail('docker-engine.guest-tools-invalid');
  const check = normalized.checks[0];
  if (check.executable.invocation.mode === 'direct') {
    const executable = [...manifestTools.values()].find((tool) => tool.path === check.executable.path);
    if (executable?.contentDigest !== check.executable.contentDigest) fail('docker-engine.guest-tools-invalid');
  } else {
    const interpreter = check.executable.invocation.interpreter;
    const tool = manifestTools.get(interpreter.toolchainId);
    if (tool?.path !== interpreter.path || tool.contentDigest !== interpreter.contentDigest) fail('docker-engine.guest-tools-invalid');
    const imageExecutable = [...manifestTools.values()].find((candidate) => candidate.path === check.executable.path);
    if (imageExecutable !== undefined && imageExecutable.contentDigest !== check.executable.contentDigest) fail('docker-engine.guest-tools-invalid');
  }
  return normalized;
}

export function buildDockerContainerCreateArguments(plan, configuration) {
  const config = validateDockerAdapterConfiguration(configuration);
  const normalized = requireDockerPlan(plan, config);
  const ownership = dockerOwnership(normalized.challenge);
  const check = normalized.checks[0];
  const candidateMount = normalized.mounts.find(({kind}) => kind === 'candidate');
  if (candidateMount === undefined) fail('docker-engine.plan-unsupported');
  const invocation = check.executable.invocation;
  const entrypoint = invocation.mode === 'direct' ? check.executable.path : invocation.interpreter.path;
  const commandArguments = invocation.mode === 'direct' ? check.arguments : [check.executable.path, ...check.arguments];
  const args = [
    'container', 'create', '--name', ownership.containerName,
    '--label', ownership.label, '--label', 'pcw.external-runtime.owner=proof-carrying-workflows',
    '--pull', 'never', '--platform', `${normalized.platform.os}/${normalized.platform.architecture}`,
    '--hostname', 'pcw-runner', '--restart', 'no', '--stop-signal', 'SIGTERM', '--no-healthcheck',
    '--network', 'none', '--read-only', '--user', `${config.uid}:${config.gid}`,
    '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=536870912,mode=1777',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--memory', String(normalized.resources.memoryBytes), '--memory-swap', String(normalized.resources.memoryBytes),
    '--cpu-period', '100000', '--cpu-quota', String(normalized.resources.cpuMillis * 100), '--pids-limit', String(normalized.resources.pids),
    '--workdir', candidateMount.targetPath, '--entrypoint', entrypoint,
  ];
  for (const mount of normalized.mounts) args.push('--mount', `type=bind,src=${mount.sourcePath},dst=${mount.targetPath},readonly`);
  for (const [name, value] of Object.entries(check.environment)) args.push('--env', `${name}=${value}`);
  args.push(normalized.image.contentId, ...commandArguments);
  return Object.freeze(args);
}

export function buildDockerStartArguments(challenge) {
  return Object.freeze(['container', 'start', '--attach', dockerOwnership(challenge).containerName]);
}

export function dockerProcessEnvironment(endpoint, configDirectory) {
  if (!ENDPOINT.test(endpoint) || endpoint.includes('..')) fail();
  absolute(configDirectory);
  return Object.freeze({
    DOCKER_CONFIG: configDirectory,
    DOCKER_HOST: endpoint,
    DOCKER_CLI_HINTS: 'false',
    HOME: '/var/empty',
  });
}

export function validateDockerRuntimeFacts(facts) {
  exact(facts, ['launcher', 'engine', 'platform', 'image', 'imageEnvironment', 'guestTools']);
  exact(facts.launcher, ['id', 'version', 'contentDigest']);
  exact(facts.engine, ['id', 'version', 'endpoint', 'contentDigest']);
  exact(facts.platform, ['os', 'architecture']); exact(facts.image, ['contentId']);
  if (!TOKEN.test(facts.launcher.id) || !TOKEN.test(facts.launcher.version) || !DIGEST.test(facts.launcher.contentDigest) ||
    !TOKEN.test(facts.engine.id) || !TOKEN.test(facts.engine.version) || !ENDPOINT.test(facts.engine.endpoint) || !DIGEST.test(facts.engine.contentDigest) ||
    facts.platform.os !== 'linux' || !['amd64', 'arm64'].includes(facts.platform.architecture) || !DIGEST.test(facts.image.contentId)) fail('docker-engine.inspection-invalid');
  validateGuestToolManifest(facts.guestTools);
  if (facts.imageEnvironment === null || typeof facts.imageEnvironment !== 'object' || Array.isArray(facts.imageEnvironment) ||
    Object.entries(facts.imageEnvironment).some(([name, value]) => !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name) || typeof value !== 'string' || CONTROL.test(value))) fail('docker-engine.inspection-invalid');
  if (facts.guestTools.imageContentId !== facts.image.contentId) fail('docker-engine.guest-tools-invalid');
  return canonicalize(facts);
}
