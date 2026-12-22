/** @copyright Copyright (c) 2026 LindemannRock */
import {constants as fsConstants} from 'node:fs';
import {lstat, mkdir, open, readdir, realpath, rm} from 'node:fs/promises';
import {join, relative, resolve, sep} from 'node:path';

import {runGitEvidence} from '@proof-carrying-workflows/evidence';
import {createSentinel, deriveExternalRuntimeAuthority, ExternalRuntimeError} from '@proof-carrying-workflows/external-runtime';
import {stableStringify} from '@proof-carrying-workflows/kernel';

import {
  buildDockerContainerCreateArguments,
  buildDockerStartArguments,
  dockerOwnership,
  dockerProcessEnvironment,
  validateDockerAdapterConfiguration,
  validateDockerRuntimeFacts,
} from './contracts.mjs';
import {digestBytes} from './digests.mjs';
import {DockerEngineAdapterError} from './errors.mjs';
import {
  inspectDockerContainer,
  inspectDockerRuntime,
  inspectOwnedDockerContainers,
  runBoundedDockerInspection,
} from './inspection.mjs';
import {verifyCachedDockerLauncher} from './acquisition.mjs';
import {verifyReadOnlyInputTrees} from './input-inspection.mjs';

const CONFIG_CONTENT = '{"auths":{},"credHelpers":{},"plugins":{}}\n';
const CONFIG_MANIFEST = 'pcw-owner.json';

function same(left, right) { return stableStringify(left) === stableStringify(right); }

async function ensureConfigRoot(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path === '/' || resolve(path) !== path) throw new DockerEngineAdapterError('docker-engine.config-invalid');
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(path) !== path || (stat.mode & 0o777) !== 0o700 ||
    (typeof process.getuid === 'function' && stat.uid !== process.getuid())) throw new DockerEngineAdapterError('docker-engine.config-invalid');
  const entries = await readdir(path, {withFileTypes: true});
  if (entries.some((entry) => entry.isSymbolicLink() || !entry.isDirectory() || !/^pcw-[0-9a-f]{24}$/u.test(entry.name))) throw new DockerEngineAdapterError('docker-engine.config-invalid');
}

async function writeExclusive(path, contents, mode) {
  const handle = await open(path, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW, mode);
  try { await handle.writeFile(contents); await handle.sync(); } finally { await handle.close(); }
}

async function syncDirectory(path) {
  const handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_DIRECTORY | fsConstants.O_NOFOLLOW);
  try { await handle.sync(); } finally { await handle.close(); }
}

async function readExactOwned(path, expected, mode) {
  const handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || (stat.mode & 0o777) !== mode || (typeof process.getuid === 'function' && stat.uid !== process.getuid()) ||
      await handle.readFile('utf8') !== expected) throw new DockerEngineAdapterError('docker-engine.config-invalid');
  } finally { await handle.close(); }
}

async function validateRunConfig(directory, challenge, ownershipLabel) {
  const stat = await lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(directory) !== directory || (stat.mode & 0o777) !== 0o700 ||
    (typeof process.getuid === 'function' && stat.uid !== process.getuid())) throw new DockerEngineAdapterError('docker-engine.config-invalid');
  const entries = (await readdir(directory, {withFileTypes: true})).sort((a, b) => a.name.localeCompare(b.name));
  if (entries.length !== 2 || entries.some((entry) => entry.isSymbolicLink() || !entry.isFile()) || entries.map(({name}) => name).join(',') !== 'config.json,pcw-owner.json') throw new DockerEngineAdapterError('docker-engine.config-invalid');
  await readExactOwned(join(directory, 'config.json'), CONFIG_CONTENT, 0o600);
  await readExactOwned(join(directory, CONFIG_MANIFEST), `${JSON.stringify({version: '1', challenge, ownershipLabel})}\n`, 0o600);
}

export async function verifyCandidateExecutable(plan, configuration = null) {
  const check = plan.checks[0];
  if (check.executable.invocation.mode !== 'interpreter') return;
  const imageTool = configuration?.guestToolManifest.tools.find(({path}) => path === check.executable.path);
  if (imageTool !== undefined) {
    if (imageTool.contentDigest !== check.executable.contentDigest) throw new ExternalRuntimeError('external-runtime.provenance-drift');
    return;
  }
  const mount = plan.mounts.find(({kind, targetPath}) => kind === 'candidate' &&
    (check.executable.path === targetPath || check.executable.path.startsWith(`${targetPath}/`)));
  if (mount === undefined) throw new ExternalRuntimeError('external-runtime.provenance-drift');
  const guestRelative = relative(mount.targetPath, check.executable.path);
  if (guestRelative === '' || guestRelative.startsWith(`..${sep}`) || guestRelative === '..' || guestRelative.startsWith('/')) throw new ExternalRuntimeError('external-runtime.provenance-drift');
  const sourcePath = join(mount.sourcePath, guestRelative);
  if (resolve(sourcePath) !== sourcePath) throw new ExternalRuntimeError('external-runtime.provenance-drift');
  const handle = await open(sourcePath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || await realpath(sourcePath) !== sourcePath || digestBytes(await handle.readFile()) !== check.executable.contentDigest) throw new ExternalRuntimeError('external-runtime.provenance-drift');
  } finally { await handle.close(); }
}

async function verifyAdapterIdentity(identity) {
  if (identity === null || typeof identity !== 'object' || typeof identity.executablePath !== 'string') throw new ExternalRuntimeError('external-runtime.provenance-drift');
  const handle = await open(identity.executablePath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || await realpath(identity.executablePath) !== identity.executablePath || digestBytes(await handle.readFile()) !== identity.contentDigest) throw new ExternalRuntimeError('external-runtime.provenance-drift');
  } finally { await handle.close(); }
}

function runtimeMatchesAuthority(facts, authority, launcher) {
  const manifestTools = facts.guestTools.tools.map(({id, contentDigest}) => ({id, contentDigest}));
  const portableEngine = {...facts.engine, endpoint: 'local'};
  return same(facts.launcher, authority.runtime.launcher) && same(portableEngine, authority.runtime.engine) && same(facts.platform, authority.runtime.platform) &&
    same(facts.image, authority.runtime.image) && same(manifestTools, authority.runtime.toolchain) &&
    authority.runtime.launcher.contentDigest === launcher.contentDigest;
}

function expectedContainer(plan, configuration) {
  const ownership = dockerOwnership(plan.challenge);
  const check = plan.checks[0];
  const invocation = check.executable.invocation;
  const candidate = plan.mounts.find(({kind}) => kind === 'candidate');
  return {
    ...ownership,
    challenge: plan.challenge,
    imageContentId: plan.image.contentId,
    user: `${configuration.uid}:${configuration.gid}`,
    memoryBytes: plan.resources.memoryBytes,
    cpuPeriod: 100000,
    cpuQuota: plan.resources.cpuMillis * 100,
    pids: plan.resources.pids,
    workingDirectory: candidate.targetPath,
    hostname: 'pcw-runner',
    entrypoint: invocation.mode === 'direct' ? check.executable.path : invocation.interpreter.path,
    arguments: invocation.mode === 'direct' ? check.arguments : [check.executable.path, ...check.arguments],
    environment: Object.entries(check.environment).map(([name, value]) => `${name}=${value}`),
    mounts: plan.mounts.map(({sourcePath: source, targetPath: target}) => ({source, target, readOnly: true})),
    tmpfs: {'/tmp': 'rw,noexec,nosuid,nodev,size=536870912,mode=1777'},
  };
}

function genericResource(challenge, kind, index) {
  return {id: `${challenge}:${kind}:${index}`, kind, ownershipLabel: `pcw-external-runtime:${challenge}`};
}

async function genericCommand(run, launcherPath, environment, args, timeoutMilliseconds = 10_000) {
  const result = await run(launcherPath, args, {cwd: environment.DOCKER_CONFIG, env: environment, timeoutMilliseconds, maxOutputBytes: 1024 * 1024});
  if (result?.exitCode !== 0) throw new DockerEngineAdapterError('docker-engine.command-failed');
  return result;
}

export async function prepareDockerRuntime({launcher, configuration, run = runBoundedDockerInspection}) {
  await ensureConfigRoot(configuration.configRoot);
  await verifyCachedDockerLauncher(launcher);
  const facts = await inspectDockerRuntime({launcherPath: launcher.path, launcherContentDigest: launcher.contentDigest, configDirectory: configuration.configRoot, configuration, run});
  return {launcher, facts};
}

export class DockerEngineAdapter {
  constructor({adapterIdentity, launcher, preparedFacts, configuration, plan, authority, run = runBoundedDockerInspection, runEvidence = runGitEvidence}) {
    this.launcher = launcher;
    this.preparedFacts = validateDockerRuntimeFacts(preparedFacts);
    this.configuration = validateDockerAdapterConfiguration(configuration);
    this.run = run;
    this.runEvidence = runEvidence;
    this.active = {plan, authority};
    this.adapterIdentity = adapterIdentity;
  }

  configDirectory(challenge) { return join(this.configuration.configRoot, dockerOwnership(challenge).containerName); }

  async environment(challenge) {
    const directory = this.configDirectory(challenge);
    await validateRunConfig(directory, challenge, `pcw-external-runtime:${challenge}`);
    return dockerProcessEnvironment(this.configuration.endpoint, directory);
  }

  async cleanupEnvironment() {
    await ensureConfigRoot(this.configuration.configRoot);
    return dockerProcessEnvironment(this.configuration.endpoint, this.configuration.configRoot);
  }

  async currentFacts(configDirectory = this.configuration.configRoot) {
    return inspectDockerRuntime({launcherPath: this.launcher.path, launcherContentDigest: this.launcher.contentDigest, configDirectory, configuration: this.configuration, run: this.run});
  }

  async requireStableRuntime(authority, configDirectory) {
    await verifyCachedDockerLauncher(this.launcher);
    await verifyAdapterIdentity(this.adapterIdentity);
    const facts = await this.currentFacts(configDirectory);
    if (!same(facts, this.preparedFacts) || !runtimeMatchesAuthority(facts, authority, this.launcher) ||
      this.active.plan.launcher.executablePath !== this.launcher.path || this.active.plan.launcher.contentDigest !== this.launcher.contentDigest ||
      !same(this.active.plan.adapter, this.adapterIdentity) ||
      Object.keys(this.active.plan.checks[0].environment).sort().join('\0') !== Object.keys(facts.imageEnvironment).sort().join('\0')) {
      throw new ExternalRuntimeError('external-runtime.runtime-drift');
    }
    return facts;
  }

  async finalize({authority}) {
    await this.requireStableRuntime(authority, this.configuration.configRoot);
    await verifyCandidateExecutable(this.active.plan, this.configuration);
    await verifyReadOnlyInputTrees(this.active.plan);
    return true;
  }

  async inventory({challenge, ownershipLabel}) {
    const ownership = dockerOwnership(challenge);
    const configDirectory = this.configDirectory(challenge);
    await ensureConfigRoot(this.configuration.configRoot);
    const environment = dockerProcessEnvironment(this.configuration.endpoint, this.configuration.configRoot);
    const resources = [];
    const found = await inspectOwnedDockerContainers({
      launcherPath: this.launcher.path, environment, challenge,
      containerName: ownership.containerName, run: this.run,
    });
    const foreignNameIds = found.nameIds.filter((id) => !found.labelIds.includes(id));
    if (foreignNameIds.length > 0) throw new ExternalRuntimeError('external-runtime.ownership-collision');
    if (found.labelIds.length > 1) throw new ExternalRuntimeError('external-runtime.ownership-invalid');
    if (found.labelIds.length === 1) resources.push(genericResource(challenge, 'container', 1));
    let configStat = null;
    try { configStat = await lstat(configDirectory); } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    if (configStat !== null) {
      // Any exact-name entry is residue. Validation/removal remains strict, so
      // corrupt or foreign entries are reported but never touched.
      resources.push(genericResource(challenge, 'temp-config', 0));
    }
    return resources;
  }

  async create(resource) {
    const challenge = resource.id.split(':').slice(0, -2).join(':');
    if (resource.ownershipLabel !== `pcw-external-runtime:${challenge}`) throw new ExternalRuntimeError('external-runtime.ownership-invalid');
    if (resource.kind === 'temp-config') {
      const directory = this.configDirectory(challenge);
      await mkdir(directory, {mode: 0o700});
      await writeExclusive(join(directory, 'config.json'), CONFIG_CONTENT, 0o600);
      await writeExclusive(join(directory, CONFIG_MANIFEST), `${JSON.stringify({version: '1', challenge, ownershipLabel: resource.ownershipLabel})}\n`, 0o600);
      await syncDirectory(directory);
      return resource;
    }
    if (resource.kind !== 'container' || this.active === null || this.active.plan.challenge !== challenge) throw new ExternalRuntimeError('external-runtime.ownership-invalid');
    const environment = await this.environment(challenge);
    await verifyCandidateExecutable(this.active.plan, this.configuration);
    await verifyReadOnlyInputTrees(this.active.plan);
    await this.requireStableRuntime(this.active.authority, this.configDirectory(challenge));
    await genericCommand(this.run, this.launcher.path, environment, buildDockerContainerCreateArguments(this.active.plan, this.configuration));
    await inspectDockerContainer({launcherPath: this.launcher.path, environment, containerName: dockerOwnership(challenge).containerName, expected: expectedContainer(this.active.plan, this.configuration), run: this.run});
    return resource;
  }

  async execute({plan, authority, signal}) {
    if (!same(this.active.plan, plan) || !same(this.active.authority, authority)) throw new ExternalRuntimeError('external-runtime.runtime-drift');
    const configDirectory = this.configDirectory(plan.challenge);
    if (signal !== null) throw new ExternalRuntimeError('external-runtime.signal');
    const environment = await this.environment(plan.challenge);
    const ownership = dockerOwnership(plan.challenge);
    await verifyCandidateExecutable(plan, this.configuration);
    await verifyReadOnlyInputTrees(plan);
    await this.requireStableRuntime(authority, configDirectory);
    const before = await inspectDockerContainer({launcherPath: this.launcher.path, environment, containerName: ownership.containerName, expected: expectedContainer(plan, this.configuration), run: this.run});
    if (before.running || before.status !== 'created' || before.oomKilled || before.dead || before.restarting || before.error !== '') throw new ExternalRuntimeError('external-runtime.runtime-drift');
    const evidenceArtifact = await this.runEvidence({
      repositoryPath: this.configuration.repositoryPath,
      baselineRevision: this.configuration.baselineRevision,
      plan: {
        version: '1', id: authority.id, authorizationId: `authorization:${authority.id}`,
        baselineSnapshot: authority.candidate.baselineSnapshot,
        checks: [{
          id: authority.orderedChecks[0].id,
          executable: {path: this.launcher.path, sha256: this.launcher.contentDigest},
          arguments: buildDockerStartArguments(plan.challenge), workingDirectory: '.', environment,
          timeoutMilliseconds: plan.resources.timeoutMilliseconds, maxOutputBytes: plan.resources.outputBytes,
        }],
      },
    });
    const after = await inspectDockerContainer({launcherPath: this.launcher.path, environment, containerName: ownership.containerName, expected: expectedContainer(plan, this.configuration), run: this.run});
    const evidenceExit = evidenceArtifact.checks[0].exitCode;
    await verifyCandidateExecutable(plan, this.configuration);
    await verifyReadOnlyInputTrees(plan);
    if (after.oomKilled) throw new ExternalRuntimeError('external-runtime.oom');
    if (after.running || after.dead || after.restarting || after.error !== '' || after.status !== 'exited') throw new ExternalRuntimeError('external-runtime.engine-lost');
    if (after.exitCode !== evidenceExit) throw new ExternalRuntimeError('external-runtime.runtime-drift');
    await this.requireStableRuntime(authority, configDirectory);
    return {
      evidenceArtifact,
      runtime: deriveExternalRuntimeAuthority(plan, authority.runtimeTrustPolicy).runtime,
      sentinels: [createSentinel(authority.orderedChecks[0], authority.challenge, evidenceExit)],
    };
  }

  challenge(resource) { return resource.id.split(':').slice(0, -2).join(':'); }

  async ownedContainer(challenge, environment) {
    const ownership = dockerOwnership(challenge);
    const found = await inspectOwnedDockerContainers({launcherPath: this.launcher.path, environment, challenge, containerName: ownership.containerName, run: this.run});
    if (found.nameIds.some((id) => !found.labelIds.includes(id)) || found.labelIds.length > 1) throw new ExternalRuntimeError('external-runtime.ownership-invalid');
    return found.labelIds.length === 1;
  }

  async containerRunning(challenge, environment) {
    const result = await genericCommand(this.run, this.launcher.path, environment, ['container', 'inspect', '--format', '{{json .State.Running}}', dockerOwnership(challenge).containerName], 3_000);
    const value = String(result.stdout).trim();
    if (value !== 'true' && value !== 'false') throw new ExternalRuntimeError('external-runtime.engine-lost');
    return value === 'true';
  }

  async stop(resource) {
    if (resource.kind !== 'container') return true;
    const challenge = this.challenge(resource); const environment = await this.cleanupEnvironment();
    const ownership = dockerOwnership(challenge);
    if (!await this.ownedContainer(challenge, environment)) return true;
    if (!await this.containerRunning(challenge, environment)) return true;
    try {
      await genericCommand(this.run, this.launcher.path, environment, ['container', 'kill', '--signal', 'TERM', ownership.containerName], 3_000);
      await genericCommand(this.run, this.launcher.path, environment, ['container', 'wait', ownership.containerName], 1_200);
      return true;
    } catch { return false; }
  }

  async kill(resource) {
    if (resource.kind !== 'container') return;
    const challenge = this.challenge(resource); const environment = await this.cleanupEnvironment();
    if (!await this.ownedContainer(challenge, environment)) return;
    if (!await this.containerRunning(challenge, environment)) return;
    await genericCommand(this.run, this.launcher.path, environment, ['container', 'kill', '--signal', 'KILL', dockerOwnership(challenge).containerName], 3_000);
  }

  async wait(resource) {
    if (resource.kind !== 'container') return;
    const challenge = this.challenge(resource); const environment = await this.cleanupEnvironment();
    if (!await this.ownedContainer(challenge, environment)) return;
    await genericCommand(this.run, this.launcher.path, environment, ['container', 'wait', dockerOwnership(challenge).containerName], 3_000);
  }

  async remove(resource) {
    const challenge = this.challenge(resource);
    if (resource.kind === 'container') {
      const environment = await this.cleanupEnvironment();
      if (!await this.ownedContainer(challenge, environment)) return;
      await genericCommand(this.run, this.launcher.path, environment, ['container', 'rm', dockerOwnership(challenge).containerName], 3_000);
      return;
    }
    if (resource.kind === 'temp-config') {
      const directory = this.configDirectory(challenge);
      const stat = await lstat(directory).catch((error) => error?.code === 'ENOENT' ? null : Promise.reject(error));
      if (stat === null) return;
      await validateRunConfig(directory, challenge, resource.ownershipLabel);
      await rm(directory, {recursive: true});
    }
  }
}
