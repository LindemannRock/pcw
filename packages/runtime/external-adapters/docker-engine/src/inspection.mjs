/** @copyright Copyright (c) 2026 LindemannRock */
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

import {canonicalize} from '@proof-carrying-workflows/kernel';

import {dockerProcessEnvironment, validateDockerAdapterConfiguration, validateDockerRuntimeFacts} from './contracts.mjs';
import {digestValue} from './digests.mjs';
import {asDockerError, DockerEngineAdapterError} from './errors.mjs';

const execFileAsync = promisify(execFile);
const INSPECTION_TIMEOUT = 5_000;
const INSPECTION_OUTPUT = 1024 * 1024;

async function defaultRun(executable, arguments_, options) {
  const result = await execFileAsync(executable, arguments_, {
    cwd: options.cwd,
    env: options.env,
    encoding: 'utf8',
    maxBuffer: options.maxOutputBytes,
    timeout: options.timeoutMilliseconds,
    windowsHide: true,
  });
  return {exitCode: 0, stdout: result.stdout, stderr: result.stderr};
}

async function query(run, launcherPath, environment, arguments_) {
  const result = await run(launcherPath, arguments_, {
    cwd: environment.DOCKER_CONFIG,
    env: environment,
    timeoutMilliseconds: INSPECTION_TIMEOUT,
    maxOutputBytes: INSPECTION_OUTPUT,
  });
  if (result === null || typeof result !== 'object' || result.exitCode !== 0 || typeof result.stdout !== 'string' ||
    Buffer.byteLength(result.stdout) + Buffer.byteLength(result.stderr ?? '') > INSPECTION_OUTPUT) {
    throw new DockerEngineAdapterError('docker-engine.inspection-failed');
  }
  return result.stdout;
}

function oneJson(value, code = 'docker-engine.inspection-invalid') {
  let parsed;
  try { parsed = JSON.parse(value); } catch { throw new DockerEngineAdapterError(code); }
  if (parsed === null || typeof parsed !== 'object') throw new DockerEngineAdapterError(code);
  return parsed;
}

function imageEnvironment(entries) {
  if (!Array.isArray(entries)) throw new DockerEngineAdapterError('docker-engine.inspection-invalid');
  const result = {};
  for (const entry of entries) {
    if (typeof entry !== 'string') throw new DockerEngineAdapterError('docker-engine.inspection-invalid');
    const separator = entry.indexOf('=');
    const name = entry.slice(0, separator);
    if (separator < 1 || Object.hasOwn(result, name)) throw new DockerEngineAdapterError('docker-engine.inspection-invalid');
    result[name] = entry.slice(separator + 1);
  }
  return result;
}

export async function inspectDockerRuntime({launcherPath, launcherContentDigest, configDirectory, configuration, run = defaultRun}) {
  try {
    const config = validateDockerAdapterConfiguration(configuration);
    const environment = dockerProcessEnvironment(config.endpoint, configDirectory);
    const versionDocument = oneJson(await query(run, launcherPath, environment, ['version', '--format', '{{json .}}']));
    const version = versionDocument.Server;
    const client = versionDocument.Client;
    const info = oneJson(await query(run, launcherPath, environment, ['info', '--format', '{{json .}}']));
    const imageRows = oneJson(await query(run, launcherPath, environment, ['image', 'inspect', config.guestToolManifest.imageContentId]));
    const image = Array.isArray(imageRows) && imageRows.length === 1 ? imageRows[0] : null;
    if (image === null || image.Id !== config.guestToolManifest.imageContentId || typeof image.Os !== 'string' || typeof image.Architecture !== 'string' ||
      version === null || typeof version !== 'object' || client === null || typeof client !== 'object' || typeof client.Version !== 'string' ||
      typeof version.Version !== 'string' || typeof version.ApiVersion !== 'string' || typeof version.Os !== 'string' || typeof version.Arch !== 'string' ||
      typeof info.ID !== 'string' || info.ID.length === 0 || image.Os !== version.Os || image.Architecture !== version.Arch) {
      throw new DockerEngineAdapterError('docker-engine.inspection-invalid');
    }
    const facts = {
      launcher: {id: 'docker-cli', version: client.Version, contentDigest: launcherContentDigest},
      engine: {
        id: `docker-${digestValue({engineId: info.ID}).slice('sha256:'.length, 'sha256:'.length + 24)}`, version: version.Version, endpoint: config.endpoint,
        contentDigest: digestValue({apiVersion: version.ApiVersion, architecture: version.Arch, defaultRuntime: info.DefaultRuntime, driver: info.Driver, engineId: info.ID, kernelVersion: info.KernelVersion, operatingSystem: info.OperatingSystem, os: version.Os, runtimes: Object.keys(info.Runtimes ?? {}).sort(), securityOptions: [...(info.SecurityOptions ?? [])].sort(), version: version.Version}),
      },
      platform: {os: version.Os, architecture: version.Arch},
      image: {contentId: image.Id},
      imageEnvironment: imageEnvironment(image.Config?.Env ?? []),
      guestTools: config.guestToolManifest,
    };
    return validateDockerRuntimeFacts(facts);
  } catch (error) { throw asDockerError(error, 'docker-engine.inspection-failed'); }
}

function valueOrEmpty(value) { return Array.isArray(value) ? value : []; }

export function validateDockerContainerInspection(value, expected) {
  try {
    const rows = typeof value === 'string' ? oneJson(value) : value;
    const container = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
    if (container === null || container.Name !== `/${expected.containerName}` || container.Image !== expected.imageContentId) throw new DockerEngineAdapterError('docker-engine.container-drift');
    const config = container.Config ?? {};
    const host = container.HostConfig ?? {};
    const state = container.State ?? {};
    const labels = config.Labels ?? {};
    const mounts = valueOrEmpty(container.Mounts).map((mount) => ({source: mount.Source, target: mount.Destination, readOnly: mount.RW === false}));
    const environment = valueOrEmpty(config.Env);
    const security = valueOrEmpty(host.SecurityOpt);
    const matches =
      labels['pcw.external-runtime.challenge'] === expected.challenge &&
      labels['pcw.external-runtime.owner'] === 'proof-carrying-workflows' &&
      host.NetworkMode === 'none' && host.ReadonlyRootfs === true && host.Privileged === false && config.User === expected.user &&
      JSON.stringify(host.Tmpfs ?? {}) === JSON.stringify(expected.tmpfs) &&
      host.CapDrop?.length === 1 && host.CapDrop[0] === 'ALL' && valueOrEmpty(host.CapAdd).length === 0 &&
      security.length === 1 && ['no-new-privileges', 'no-new-privileges:true'].includes(security[0]) &&
      valueOrEmpty(host.Devices).length === 0 && Object.keys(host.PortBindings ?? {}).length === 0 &&
      host.RestartPolicy?.Name === 'no' && host.RestartPolicy?.MaximumRetryCount === 0 &&
      host.Memory === expected.memoryBytes && host.MemorySwap === expected.memoryBytes && host.CpuPeriod === expected.cpuPeriod && host.CpuQuota === expected.cpuQuota && host.PidsLimit === expected.pids &&
      config.AttachStdin === false && config.OpenStdin === false && config.StdinOnce === false && config.Tty === false &&
      config.Hostname === expected.hostname &&
      config.StopSignal === 'SIGTERM' && JSON.stringify(config.Healthcheck?.Test) === JSON.stringify(['NONE']) &&
      config.WorkingDir === expected.workingDirectory && config.Entrypoint?.length === 1 && config.Entrypoint[0] === expected.entrypoint &&
      JSON.stringify(config.Cmd ?? []) === JSON.stringify(expected.arguments) &&
      JSON.stringify([...environment].sort()) === JSON.stringify([...expected.environment].sort()) &&
      JSON.stringify(mounts.sort((a, b) => a.target.localeCompare(b.target))) === JSON.stringify([...expected.mounts].sort((a, b) => a.target.localeCompare(b.target)));
    if (!matches) throw new DockerEngineAdapterError('docker-engine.container-drift');
    if (typeof state.Status !== 'string' || typeof state.OOMKilled !== 'boolean' || typeof state.Dead !== 'boolean' ||
      typeof state.Restarting !== 'boolean' || typeof state.Error !== 'string') throw new DockerEngineAdapterError('docker-engine.container-drift');
    return canonicalize({id: container.Id, status: state.Status, running: state.Running === true, restarting: state.Restarting, oomKilled: state.OOMKilled, dead: state.Dead, error: state.Error, exitCode: state.ExitCode});
  } catch (error) { throw asDockerError(error, 'docker-engine.container-drift'); }
}

export async function inspectDockerContainer({launcherPath, environment, containerName, expected, run = defaultRun}) {
  const output = await query(run, launcherPath, environment, ['container', 'inspect', containerName]);
  return validateDockerContainerInspection(output, expected);
}

export async function inspectOwnedDockerContainers({launcherPath, environment, challenge, containerName, run = defaultRun}) {
  const byLabel = (await query(run, launcherPath, environment, ['container', 'ls', '--all', '--quiet', '--filter', `label=pcw.external-runtime.challenge=${challenge}`])).trim().split('\n').filter(Boolean);
  const byName = (await query(run, launcherPath, environment, ['container', 'ls', '--all', '--quiet', '--filter', `name=^/${containerName}$`])).trim().split('\n').filter(Boolean);
  return canonicalize({labelIds: [...new Set(byLabel)].sort(), nameIds: [...new Set(byName)].sort()});
}

export {defaultRun as runBoundedDockerInspection};
