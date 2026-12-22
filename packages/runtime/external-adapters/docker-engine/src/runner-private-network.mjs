/** @copyright Copyright (c) 2026 LindemannRock */
import {execFile} from 'node:child_process';
import {constants as fsConstants} from 'node:fs';
import {lstat, mkdir, open, readFile, readdir, realpath, rm, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {promisify} from 'node:util';

import {runGitEvidence} from '@proof-carrying-workflows/evidence';
import {
  computeRunnerPrivateNetworkAuthorityDigest,
  validatePlanAgainstRunnerPrivateNetworkAuthority,
} from '@proof-carrying-workflows/runner-private-network-profile/contracts';
import {stableStringify, canonicalize} from '@proof-carrying-workflows/kernel';

import {verifyCachedDockerLauncher} from './acquisition.mjs';
import {digestBytes, digestValue} from './digests.mjs';
import {verifyReadOnlyInputTrees} from './input-inspection.mjs';
import {DockerEngineAdapterError} from './errors.mjs';

const execFileAsync = promisify(execFile);
const CONFIG = '{"auths":{},"credHelpers":{},"plugins":{}}\n';
const SAFE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/u;

function fail(code) { throw new DockerEngineAdapterError(code); }
function same(a, b) { return stableStringify(canonicalize(a)) === stableStringify(canonicalize(b)); }
function names(challenge) {
  const suffix = digestValue({challenge}).slice(7, 31);
  return {network: `pcw-net-${suffix}`, database: `pcw-db-${suffix}`, application: `pcw-app-${suffix}`, label: `pcw.runner-private-network.challenge=${challenge}`};
}
function env(configDirectory, endpoint) {
  return {DOCKER_CONFIG: configDirectory, DOCKER_HOST: endpoint, DOCKER_CLI_HINTS: 'false', HOME: '/var/empty', LANG: 'C', LC_ALL: 'C', PATH: '/usr/bin:/bin'};
}

async function command(executable, environment, args, {timeoutMilliseconds = 10_000, maxOutputBytes = 1024 * 1024, accept = [0]} = {}) {
  try {
    const result = await execFileAsync(executable, args, {cwd: environment.DOCKER_CONFIG, env: environment, encoding: 'utf8', timeout: timeoutMilliseconds, maxBuffer: maxOutputBytes, windowsHide: true});
    if (!accept.includes(0)) fail('docker-engine.cluster-command-failed');
    return {exitCode: 0, stdout: result.stdout, stderr: result.stderr};
  } catch (error) {
    if (typeof error?.code === 'number' && accept.includes(error.code)) return {exitCode: error.code, stdout: String(error.stdout ?? ''), stderr: String(error.stderr ?? '')};
    fail(error?.killed ? 'docker-engine.cluster-timeout' : 'docker-engine.cluster-command-failed');
  }
}

async function exactTaskRoot(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path === '/' || resolve(path) !== path || await realpath(path) !== path) fail('docker-engine.cluster-root-invalid');
  const metadata = await lstat(path);
  if (!metadata.isDirectory() || metadata.isSymbolicLink() || (metadata.mode & 0o777) !== 0o700 || (typeof process.getuid === 'function' && metadata.uid !== process.getuid()) || (await readdir(path)).length !== 0) fail('docker-engine.cluster-root-invalid');
}

async function writeConfig(taskRoot) {
  const directory = join(taskRoot, 'docker-config');
  await mkdir(directory, {mode: 0o700});
  await writeFile(join(directory, 'config.json'), CONFIG, {mode: 0o600, flag: 'wx'});
  return directory;
}

async function inspectOne(executable, environment, args) {
  const result = await command(executable, environment, args);
  let value;
  try { value = JSON.parse(result.stdout); } catch { fail('docker-engine.cluster-inspection-invalid'); }
  return value;
}

async function inspectImage(executable, environment, contentId, platform) {
  const rows = await inspectOne(executable, environment, ['image', 'inspect', contentId]);
  if (!Array.isArray(rows) || rows.length !== 1 || rows[0].Id !== contentId || rows[0].Os !== platform.os || rows[0].Architecture !== platform.architecture) fail('docker-engine.cluster-image-invalid');
  return digestValue({id: rows[0].Id, os: rows[0].Os, architecture: rows[0].Architecture, config: rows[0].Config});
}

function applicationCreateArguments(plan, resourceNames, uid, gid) {
  const template = plan.applicationTemplate;
  const check = template.checks[0];
  const invocation = check.executable.invocation;
  const candidate = template.mounts.find(({kind}) => kind === 'candidate');
  const args = ['container', 'create', '--name', resourceNames.application, '--label', resourceNames.label,
    '--label', 'pcw.runner-private-network.owner=proof-carrying-workflows', '--pull', 'never', '--platform', `${template.platform.os}/${template.platform.architecture}`,
    '--hostname', 'pcw-runner', '--restart', 'no', '--stop-signal', 'SIGTERM', '--no-healthcheck', '--network', resourceNames.network,
    '--read-only', '--user', `${uid}:${gid}`, '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=536870912,mode=1777',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--memory', String(template.resources.memoryBytes), '--memory-swap', String(template.resources.memoryBytes),
    '--cpu-period', '100000', '--cpu-quota', String(template.resources.cpuMillis * 100), '--pids-limit', String(template.resources.pids),
    '--workdir', candidate.targetPath, '--entrypoint', invocation.mode === 'direct' ? check.executable.path : invocation.interpreter.path];
  for (const mount of template.mounts) args.push('--mount', `type=bind,src=${mount.sourcePath},dst=${mount.targetPath},readonly`);
  for (const [name, value] of Object.entries(check.environment)) args.push('--env', `${name}=${value}`);
  args.push(template.image.contentId, ...(invocation.mode === 'direct' ? check.arguments : [check.executable.path, ...check.arguments]));
  return args;
}

function databaseCreateArguments(plan, resourceNames, databaseConfiguration) {
  const database = plan.database;
  return ['container', 'create', '--name', resourceNames.database, '--label', resourceNames.label,
    '--label', 'pcw.runner-private-network.owner=proof-carrying-workflows', '--pull', 'never', '--platform', `${database.platform.os}/${database.platform.architecture}`,
    '--hostname', 'db', '--restart', 'no', '--stop-signal', 'SIGTERM', '--network', resourceNames.network, '--network-alias', 'db',
    '--read-only', '--user', databaseConfiguration.user, '--tmpfs', `/var/lib/mysql:rw,nosuid,nodev,size=${databaseConfiguration.dataBytes},mode=0700,uid=${databaseConfiguration.uid},gid=${databaseConfiguration.gid}`,
    '--tmpfs', `/var/run/mysqld:rw,nosuid,nodev,size=16777216,mode=0750,uid=${databaseConfiguration.uid},gid=${databaseConfiguration.gid}`,
    '--tmpfs', `/var/lib/mysql-files:rw,nosuid,nodev,size=16777216,mode=0750,uid=${databaseConfiguration.uid},gid=${databaseConfiguration.gid}`,
    '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=134217728,mode=1777', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--memory', String(database.resources.memoryBytes), '--memory-swap', String(database.resources.memoryBytes), '--pids-limit', String(database.resources.pids),
    ...Object.entries(databaseConfiguration.environment).flatMap(([name, value]) => ['--env', `${name}=${value}`]), database.image.contentId];
}

async function inspectResources(executable, environment, plan, resourceNames) {
  const [appRows, dbRows, networkRows] = await Promise.all([
    inspectOne(executable, environment, ['container', 'inspect', resourceNames.application]),
    inspectOne(executable, environment, ['container', 'inspect', resourceNames.database]),
    inspectOne(executable, environment, ['network', 'inspect', resourceNames.network]),
  ]);
  if (![appRows, dbRows, networkRows].every((rows) => Array.isArray(rows) && rows.length === 1)) fail('docker-engine.cluster-inspection-invalid');
  const app = appRows[0]; const db = dbRows[0]; const network = networkRows[0];
  const labels = [app.Config?.Labels, db.Config?.Labels, network.Labels];
  if (labels.some((value) => value?.['pcw.runner-private-network.challenge'] !== plan.challenge) ||
    app.HostConfig?.NetworkMode !== resourceNames.network || db.HostConfig?.NetworkMode !== resourceNames.network ||
    network.Internal !== true || network.Driver !== 'bridge' || Object.keys(app.HostConfig?.PortBindings ?? {}).length !== 0 || Object.keys(db.HostConfig?.PortBindings ?? {}).length !== 0 ||
    app.HostConfig?.ReadonlyRootfs !== true || db.HostConfig?.ReadonlyRootfs !== true || app.HostConfig?.Privileged !== false || db.HostConfig?.Privileged !== false ||
    app.HostConfig?.CapDrop?.join(',') !== 'ALL' || db.HostConfig?.CapDrop?.join(',') !== 'ALL') fail('docker-engine.cluster-containment-drift');
  return {
    facts: {
      applicationContainerDigest: digestValue({id: app.Id, image: app.Image, host: app.HostConfig, config: app.Config, state: app.State}),
      databaseContainerDigest: digestValue({id: db.Id, image: db.Image, host: db.HostConfig, config: db.Config, state: db.State}),
      networkDigest: digestValue({id: network.Id, driver: network.Driver, internal: network.Internal, labels: network.Labels, options: network.Options}),
    },
    applicationState: {status: app.State?.Status, running: app.State?.Running, exitCode: app.State?.ExitCode, oomKilled: app.State?.OOMKilled},
    databaseState: {status: db.State?.Status, running: db.State?.Running, exitCode: db.State?.ExitCode, oomKilled: db.State?.OOMKilled},
  };
}

async function ownedIds(executable, environment, label) {
  const rows = await command(executable, environment, ['container', 'ls', '--all', '--quiet', '--filter', `label=${label}`]);
  const networks = await command(executable, environment, ['network', 'ls', '--quiet', '--filter', `label=${label}`]);
  return {containers: rows.stdout.trim().split('\n').filter(Boolean).sort(), networks: networks.stdout.trim().split('\n').filter(Boolean).sort()};
}

async function cleanup(executable, environment, plan, resourceNames) {
  const failures = [];
  for (const name of [resourceNames.application, resourceNames.database]) {
    try { await command(executable, environment, ['container', 'rm', '--force', name], {timeoutMilliseconds: 15_000, accept: [0, 1]}); } catch { failures.push('container'); }
  }
  try { await command(executable, environment, ['network', 'rm', resourceNames.network], {timeoutMilliseconds: 10_000, accept: [0, 1]}); } catch { failures.push('network'); }
  const remaining = await ownedIds(executable, environment, resourceNames.label);
  if (failures.length > 0 || remaining.containers.length > 0 || remaining.networks.length > 0) fail('docker-engine.cluster-cleanup-failed');
  return {state: 'confirmed', resourceDigests: plan.cleanup.resources.map((kind) => ({kind, digest: digestValue({kind, challenge: plan.challenge, removed: true})})), zeroResidueDigest: digestValue({challenge: plan.challenge, containers: [], networks: [], config: 'removed'})};
}

function validateConfiguration(value, plan) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('docker-engine.cluster-configuration-invalid');
  const keys = ['endpoint', 'taskRoot', 'repositoryPath', 'baselineRevision', 'launcher', 'uid', 'gid', 'database'];
  if (Object.keys(value).sort().join('\0') !== keys.sort().join('\0') || value.endpoint !== 'unix:///var/run/docker.sock' || !Number.isSafeInteger(value.uid) || value.uid <= 0 || !Number.isSafeInteger(value.gid) || value.gid <= 0) fail('docker-engine.cluster-configuration-invalid');
  const db = value.database;
  if (db === null || typeof db !== 'object' || Object.keys(db).sort().join('\0') !== ['arguments', 'dataBytes', 'environment', 'gid', 'toolPath', 'uid', 'user'].sort().join('\0') || !SAFE.test(db.user) || typeof db.toolPath !== 'string' || !db.toolPath.startsWith('/') || resolve(db.toolPath) !== db.toolPath || !Number.isSafeInteger(db.uid) || db.uid <= 0 || !Number.isSafeInteger(db.gid) || db.gid <= 0 || !Number.isSafeInteger(db.dataBytes) || db.dataBytes < 268435456) fail('docker-engine.cluster-configuration-invalid');
  if (digestValue(db.environment) !== plan.database.environmentDigest || digestValue(db.arguments) !== plan.database.readiness.argumentsDigest || !Array.isArray(db.arguments) || db.arguments.some((value) => typeof value !== 'string')) fail('docker-engine.cluster-configuration-invalid');
}

export {
  applicationCreateArguments as buildRunnerPrivateNetworkApplicationCreateArguments,
  databaseCreateArguments as buildRunnerPrivateNetworkDatabaseCreateArguments,
  names as runnerPrivateNetworkDockerNames,
};

export async function runDockerRunnerPrivateNetwork({plan: planValue, authority: authorityValue, configuration, runEvidence = runGitEvidence}) {
  const authority = validatePlanAgainstRunnerPrivateNetworkAuthority(planValue, authorityValue);
  const plan = canonicalize(planValue); validateConfiguration(configuration, plan); await exactTaskRoot(configuration.taskRoot);
  const resourceNames = names(plan.challenge); let configDirectory = null; let environment = null; let cleanupProof = null; let executionError = null; let phase = 'preflight';
  try {
    await verifyCachedDockerLauncher(configuration.launcher);
    configDirectory = await writeConfig(configuration.taskRoot); environment = env(configDirectory, configuration.endpoint);
    phase = 'image-inspection';
    await inspectImage(configuration.launcher.path, environment, plan.applicationTemplate.image.contentId, plan.applicationTemplate.platform);
    await inspectImage(configuration.launcher.path, environment, plan.database.image.contentId, plan.database.platform);
    const collision = await ownedIds(configuration.launcher.path, environment, resourceNames.label);
    if (collision.containers.length > 0 || collision.networks.length > 0) fail('docker-engine.cluster-ownership-collision');
    await verifyReadOnlyInputTrees(plan.applicationTemplate);
    phase = 'network-create';
    await command(configuration.launcher.path, environment, ['network', 'create', '--driver', 'bridge', '--internal', '--label', resourceNames.label, '--label', 'pcw.runner-private-network.owner=proof-carrying-workflows', resourceNames.network]);
    phase = 'database-create';
    await command(configuration.launcher.path, environment, databaseCreateArguments(plan, resourceNames, configuration.database));
    phase = 'database-start';
    await command(configuration.launcher.path, environment, ['container', 'start', resourceNames.database]);
    phase = 'database-readiness';
    let ready = false;
    for (let attempt = 0; attempt < plan.database.readiness.retries; attempt += 1) {
      const checked = await command(configuration.launcher.path, environment, ['container', 'exec', resourceNames.database, configuration.database.toolPath, ...configuration.database.arguments], {timeoutMilliseconds: plan.database.readiness.timeoutMilliseconds, accept: [0, 1]});
      if (checked.exitCode === 0) { ready = true; break; }
      await new Promise((resolveReady) => setTimeout(resolveReady, plan.database.readiness.intervalMilliseconds));
    }
    if (!ready) fail('docker-engine.cluster-database-not-ready');
    const toolHash = await command(configuration.launcher.path, environment, ['container', 'exec', resourceNames.database, '/usr/bin/sha256sum', configuration.database.toolPath]);
    const observedToolDigest = `sha256:${toolHash.stdout.trim().split(/\s+/u)[0]}`;
    if (observedToolDigest !== plan.database.readiness.tool.contentDigest) fail('docker-engine.cluster-database-tool-drift');
    phase = 'application-create';
    await command(configuration.launcher.path, environment, applicationCreateArguments(plan, resourceNames, configuration.uid, configuration.gid));
    phase = 'pre-execution-inspection';
    const beforeFacts = await inspectResources(configuration.launcher.path, environment, plan, resourceNames);
    if (beforeFacts.applicationState.status !== 'created' || beforeFacts.applicationState.running !== false || beforeFacts.databaseState.running !== true || beforeFacts.databaseState.oomKilled !== false) fail('docker-engine.cluster-runtime-drift');
    phase = 'application-execution';
    const evidenceArtifact = await runEvidence({repositoryPath: configuration.repositoryPath, baselineRevision: configuration.baselineRevision, plan: {version: '1', id: authority.id, authorizationId: `authorization:${authority.id}`, baselineSnapshot: authority.application.authority.candidate.baselineSnapshot, checks: [{id: authority.application.authority.orderedChecks[0].id, executable: {path: configuration.launcher.path, sha256: configuration.launcher.contentDigest}, arguments: ['container', 'start', '--attach', resourceNames.application], workingDirectory: '.', environment, timeoutMilliseconds: plan.applicationTemplate.resources.timeoutMilliseconds, maxOutputBytes: plan.applicationTemplate.resources.outputBytes}]}});
    phase = 'post-execution-inspection';
    const afterFacts = await inspectResources(configuration.launcher.path, environment, plan, resourceNames);
    if (evidenceArtifact.checks[0].exitCode !== 0 || afterFacts.applicationState.status !== 'exited' || afterFacts.applicationState.running !== false || afterFacts.applicationState.oomKilled !== false || afterFacts.applicationState.exitCode !== evidenceArtifact.checks[0].exitCode || afterFacts.databaseState.running !== true || afterFacts.databaseState.oomKilled !== false || !same(beforeFacts.facts.networkDigest, afterFacts.facts.networkDigest)) fail('docker-engine.cluster-check-failed');
    await verifyReadOnlyInputTrees(plan.applicationTemplate);
    cleanupProof = await cleanup(configuration.launcher.path, environment, plan, resourceNames);
    await rm(configDirectory, {recursive: true}); configDirectory = null;
    cleanupProof.zeroResidueDigest = digestValue({challenge: plan.challenge, containers: [], networks: [], config: 'removed'});
    return {status: 'completed', evidenceArtifact, runtime: {...afterFacts.facts, databaseReadinessDigest: digestValue({tool: plan.database.readiness.tool, argumentsDigest: plan.database.readiness.argumentsDigest, ready: true})}, cleanup: cleanupProof, authorityDigest: computeRunnerPrivateNetworkAuthorityDigest(authority)};
  } catch (error) {
    executionError = error;
    if (error?.code === 'docker-engine.cluster-command-failed') executionError = new DockerEngineAdapterError(`docker-engine.cluster-${phase}-failed`);
  }
  try {
    if (environment !== null) cleanupProof = await cleanup(configuration.launcher.path, environment, plan, resourceNames);
    if (configDirectory !== null) await rm(configDirectory, {recursive: true});
  } catch { return {status: 'failed', code: 'docker-engine.cluster-cleanup-failed', cleanup: null}; }
  return {status: 'failed', code: executionError?.code ?? 'docker-engine.cluster-failed', cleanup: cleanupProof};
}
