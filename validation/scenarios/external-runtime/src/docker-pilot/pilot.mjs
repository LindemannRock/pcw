/** @copyright Copyright (c) 2026 LindemannRock */
import {execFile} from 'node:child_process';
import {createHash, generateKeyPairSync} from 'node:crypto';
import {constants as fsConstants} from 'node:fs';
import {lstat, mkdir, mkdtemp, open, readFile, realpath, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, join, resolve} from 'node:path';
import {promisify} from 'node:util';

import {keyIdFromPublicKey, publicKeyRecordFromKey} from '@proof-carrying-workflows/authenticated-provenance';
import {computeExternalRuntimeTrustPolicyDigest} from '@proof-carrying-workflows/authenticated-provenance/runtime-v2';
import {acquireDockerLauncher} from '@proof-carrying-workflows/docker-engine-adapter/acquisition';
import {DockerEngineAdapter, prepareDockerRuntime} from '@proof-carrying-workflows/docker-engine-adapter/adapter';
import {computeReadOnlyInputTreeDigest} from '@proof-carrying-workflows/docker-engine-adapter/input-inspection';
import {validateGuestToolManifest} from '@proof-carrying-workflows/docker-engine-adapter/contracts';
import {
  computeExternalRuntimeAuthorityDigest,
  computeExternalRuntimePlanDigest,
  deriveExternalRuntimeAuthority,
} from '@proof-carrying-workflows/external-runtime';
import {runExternalRuntime} from '@proof-carrying-workflows/external-runtime/supervisor';
import {verifyExternalRuntimeEvidenceEnvelope} from '@proof-carrying-workflows/external-runtime/verification';
import {captureGitWorktreeTransition} from '@proof-carrying-workflows/git-adapter';

const execFileAsync = promisify(execFile);
const DIGEST = /^sha256:[0-9a-f]{64}$/u;

function sha(bytes) { return `sha256:${createHash('sha256').update(bytes).digest('hex')}`; }
function blocker(code) { return {version: '1', status: 'blocked', code}; }

function requiredEnvironment(environment) {
  if (environment.PCW_DOCKER_PILOT !== '1') return blocker('docker-pilot.opt-in-required');
  if (typeof environment.PCW_DOCKER_LAUNCHER !== 'string' || !environment.PCW_DOCKER_LAUNCHER.startsWith('/') || resolve(environment.PCW_DOCKER_LAUNCHER) !== environment.PCW_DOCKER_LAUNCHER) return blocker('docker-pilot.launcher-anchor-required');
  if (typeof environment.PCW_DOCKER_LAUNCHER_DIGEST !== 'string' || !DIGEST.test(environment.PCW_DOCKER_LAUNCHER_DIGEST)) return blocker('docker-pilot.launcher-digest-anchor-required');
  if (typeof environment.PCW_DOCKER_IMAGE_ID !== 'string' || !DIGEST.test(environment.PCW_DOCKER_IMAGE_ID)) return blocker('docker-pilot.immutable-image-anchor-required');
  if (typeof environment.PCW_DOCKER_GUEST_MANIFEST !== 'string' || !environment.PCW_DOCKER_GUEST_MANIFEST.startsWith('/') || resolve(environment.PCW_DOCKER_GUEST_MANIFEST) !== environment.PCW_DOCKER_GUEST_MANIFEST) return blocker('docker-pilot.guest-tool-anchor-required');
  if (typeof environment.PCW_DOCKER_GUEST_MANIFEST_DIGEST !== 'string' || !DIGEST.test(environment.PCW_DOCKER_GUEST_MANIFEST_DIGEST)) return blocker('docker-pilot.guest-tool-digest-anchor-required');
  if (!['amd64', 'arm64'].includes(environment.PCW_DOCKER_PLATFORM)) return blocker('docker-pilot.platform-anchor-required');
  return null;
}

async function readAnchoredRegularFile(path, expectedDigest, maximumBytes) {
  const metadata = await lstat(path);
  if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > maximumBytes || await realpath(path) !== path) throw new Error('docker-pilot.anchor-invalid');
  const handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maximumBytes) throw new Error('docker-pilot.anchor-invalid');
    const bytes = await handle.readFile();
    if (sha(bytes) !== expectedDigest) throw new Error('docker-pilot.anchor-invalid');
    return bytes;
  } finally { await handle.close(); }
}

async function initializeCandidate(root) {
  const repositoryPath = join(root, 'candidate');
  await mkdir(repositoryPath, {mode: 0o755});
  await writeFile(join(repositoryPath, 'pass.mjs'), "process.stdout.write('docker-pass\\n');\n");
  await writeFile(join(repositoryPath, 'fail.mjs'), "process.stderr.write('docker-fail\\n'); process.exit(7);\n");
  await writeFile(join(repositoryPath, 'timeout.mjs'), 'setInterval(() => {}, 1000);\n');
  await execFileAsync('git', ['init', '--quiet'], {cwd: repositoryPath});
  await execFileAsync('git', ['config', 'user.email', 'pcw@example.invalid'], {cwd: repositoryPath});
  await execFileAsync('git', ['config', 'user.name', 'PCW Docker Pilot'], {cwd: repositoryPath});
  await execFileAsync('git', ['add', '.'], {cwd: repositoryPath});
  await execFileAsync('git', ['commit', '--quiet', '-m', 'synthetic docker pilot'], {cwd: repositoryPath});
  const capture = await captureGitWorktreeTransition({repositoryPath, baselineRevision: 'HEAD'});
  return {repositoryPath, capture};
}

function signingFixture() {
  const {privateKey, publicKey} = generateKeyPairSync('ed25519');
  const keyId = keyIdFromPublicKey(publicKey);
  const runtimeTrustPolicy = {version: '2', format: 'proof-carrying-workflows.external-runtime-runner-trust-policy', id: 'docker-pilot-policy', generation: 1, keys: [{keyId, algorithm: 'ed25519', publicKey: publicKeyRecordFromKey(publicKey), roles: ['external-runtime-runner'], status: 'active'}]};
  return {privateKey, runtimeTrustPolicy, expectedRuntimeTrustPolicyDigest: computeExternalRuntimeTrustPolicyDigest(runtimeTrustPolicy)};
}

async function proveAllJournalsTerminal(root) {
  const directories = (await readdir(root, {withFileTypes: true})).filter((entry) => entry.isDirectory() && entry.name.startsWith('journal-'));
  if (directories.length !== 3) throw new Error('docker-pilot.journal-incomplete');
  for (const directory of directories) {
    const names = await readdir(join(root, directory.name));
    if (names.length !== 1) throw new Error('docker-pilot.journal-incomplete');
    const events = (await readFile(join(root, directory.name, names[0]), 'utf8')).trim().split('\n').map(JSON.parse);
    const final = events.at(-1)?.transition;
    const terminal = final === 'run-completed' || final === 'recovery-completed' ||
      (final === 'run-failed' && events.some(({transition}) => transition === 'cleanup-confirmed'));
    if (!terminal) throw new Error('docker-pilot.journal-incomplete');
  }
}

export async function inspectPilotCleanupState(root, configRoot, startedRuns) {
  try {
    if ((await readdir(configRoot)).length !== 0) return false;
    for (const {adapter, challenge} of startedRuns) {
      if ((await adapter.inventory({challenge, ownershipLabel: `pcw-external-runtime:${challenge}`})).length !== 0) return false;
    }
    const directories = (await readdir(root, {withFileTypes: true})).filter((entry) => entry.isDirectory() && entry.name.startsWith('journal-'));
    for (const directory of directories) {
      const names = await readdir(join(root, directory.name));
      if (names.length !== 1) return false;
      const events = (await readFile(join(root, directory.name, names[0]), 'utf8')).trim().split('\n').map(JSON.parse);
      const final = events.at(-1)?.transition;
      if (!(final === 'run-completed' || (final === 'run-failed' && events.some(({transition}) => transition === 'cleanup-confirmed')))) return false;
    }
    return true;
  } catch { return false; }
}

export function validatePilotScenarioOutcomes(scenarios) {
  const expected = [
    {name: 'pass', status: 'completed', classification: 'pass', code: null},
    {name: 'fail', status: 'completed', classification: 'fail', code: null},
    {name: 'timeout', status: 'runner-failure', classification: null, code: 'external-runtime.timeout'},
  ];
  if (JSON.stringify(scenarios) !== JSON.stringify(expected)) throw new Error('docker-pilot.outcome-invalid');
  return scenarios;
}

async function scenario({root, name, timeoutMilliseconds, launcher, preparedFacts, configuration, adapterIdentity, capture, signing, startedRuns}) {
  const challenge = `challenge:docker-pilot-${name}-0001`;
  const interpreter = configuration.guestToolManifest.tools[0];
  const scriptName = `${name}.mjs`;
  const scriptBytes = await readFile(join(configuration.repositoryPath, scriptName));
  const candidateTree = await computeReadOnlyInputTreeDigest(configuration.repositoryPath);
  const plan = {
    version: '2', format: 'proof-carrying-workflows.external-runtime-plan', id: `docker-pilot-${name}`, challenge,
    adapter: adapterIdentity,
    launcher: {id: preparedFacts.launcher.id, version: preparedFacts.launcher.version, executablePath: launcher.path, contentDigest: launcher.contentDigest},
    engine: {...preparedFacts.engine, endpoint: 'local'}, platform: preparedFacts.platform, image: preparedFacts.image,
    candidate: {baselineSnapshot: capture.repositoryState.baselineSnapshot, resultSnapshot: capture.repositoryState.resultSnapshot},
    checks: [{id: 'quality', executable: {path: `/workspace/candidate/${scriptName}`, contentDigest: sha(scriptBytes), invocation: {mode: 'interpreter', interpreter: {toolchainId: interpreter.id, path: interpreter.path, contentDigest: interpreter.contentDigest}}}, toolchainIds: [interpreter.id], arguments: [], environment: preparedFacts.imageEnvironment, targetExit: 0}],
    toolchain: configuration.guestToolManifest.tools.map(({id, contentDigest}) => ({id, contentDigest})),
    inputs: [{id: 'candidate', kind: 'candidate', sourcePath: configuration.repositoryPath, contentDigest: candidateTree.contentDigest}],
    mounts: [{id: 'candidate', kind: 'candidate', inputId: 'candidate', sourcePath: configuration.repositoryPath, targetPath: '/workspace/candidate', readOnly: true, contentDigest: candidateTree.contentDigest}],
    network: {mode: 'none', publishedPorts: []}, security: {user: 'non-root', noNewPrivileges: true, capabilities: 'drop-all', devices: [], secrets: [], hostSocket: false},
    resources: {cpuMillis: 500, memoryBytes: 134217728, pids: 64, timeoutMilliseconds, outputBytes: 65536},
    cleanup: {ownership: 'runner-ephemeral-only', resourceKinds: ['temp-config', 'container'], zeroResidueRequired: true},
  };
  const expectedPlanDigest = computeExternalRuntimePlanDigest(plan);
  const authority = deriveExternalRuntimeAuthority(plan, {id: signing.runtimeTrustPolicy.id, generation: signing.runtimeTrustPolicy.generation, digest: signing.expectedRuntimeTrustPolicyDigest});
  const expectedAuthorityDigest = computeExternalRuntimeAuthorityDigest(authority);
  const adapter = new DockerEngineAdapter({adapterIdentity, launcher, preparedFacts, configuration, plan, authority});
  startedRuns.push({adapter, challenge});
  const journalDirectory = join(root, `journal-${name}`);
  const result = await runExternalRuntime({plan, authority, expectedPlanDigest, expectedAuthorityDigest, runtimeTrustPolicy: signing.runtimeTrustPolicy, expectedRuntimeTrustPolicyDigest: signing.expectedRuntimeTrustPolicyDigest, privateKey: signing.privateKey, adapter, journalDirectory, signal: null});
  const residue = await adapter.inventory({challenge, ownershipLabel: `pcw-external-runtime:${challenge}`});
  if (residue.length !== 0) throw new Error('docker-pilot.residue');
  const verification = result.status === 'completed' ? verifyExternalRuntimeEvidenceEnvelope(result.envelope, {authority, expectedAuthorityDigest, expectedPlanDigest, runtimeTrustPolicy: signing.runtimeTrustPolicy, expectedRuntimeTrustPolicyDigest: signing.expectedRuntimeTrustPolicyDigest, plan}) : null;
  return {name, status: result.status, classification: verification?.evidenceRecords[0].result ?? null, code: result.code ?? null};
}

export async function runOptInDockerPilot(environment = process.env) {
  const missing = requiredEnvironment(environment);
  if (missing !== null) return missing;
  let root = null;
  let configRoot = null;
  let removeRoot = true;
  const startedRuns = [];
  try {
    const manifestBytes = await readAnchoredRegularFile(environment.PCW_DOCKER_GUEST_MANIFEST, environment.PCW_DOCKER_GUEST_MANIFEST_DIGEST, 1024 * 1024);
    const guestToolManifest = validateGuestToolManifest(JSON.parse(manifestBytes.toString('utf8')));
    if (guestToolManifest.imageContentId !== environment.PCW_DOCKER_IMAGE_ID) return blocker('docker-pilot.guest-image-anchor-mismatch');
    root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-docker-pilot.')));
    const cacheDirectory = join(root, 'cache');
    configRoot = join(root, 'docker-config');
    await mkdir(configRoot, {mode: 0o700});
    const launcher = await acquireDockerLauncher({sourcePath: environment.PCW_DOCKER_LAUNCHER, cacheDirectory});
    if (launcher.contentDigest !== environment.PCW_DOCKER_LAUNCHER_DIGEST) return blocker('docker-pilot.launcher-anchor-mismatch');
    const candidate = await initializeCandidate(root);
    const configuration = {version: '1', endpoint: 'unix:///var/run/docker.sock', cacheDirectory, configRoot, repositoryPath: candidate.repositoryPath, baselineRevision: 'HEAD', uid: 65532, gid: 65532, guestToolManifest};
    const prepared = await prepareDockerRuntime({launcher, configuration});
    if (prepared.facts.platform.architecture !== environment.PCW_DOCKER_PLATFORM) return blocker('docker-pilot.platform-mismatch');
    const adapterDescriptorPath = join(root, 'docker-adapter.identity');
    const adapterDescriptor = Buffer.from('proof-carrying-workflows/docker-engine-adapter@0.1.0\n');
    await writeFile(adapterDescriptorPath, adapterDescriptor, {mode: 0o400});
    const adapterIdentity = {id: 'docker-engine-adapter', version: '0.1.0', executablePath: adapterDescriptorPath, contentDigest: sha(adapterDescriptor)};
    const signing = signingFixture();
    const scenarios = [];
    scenarios.push(await scenario({root, name: 'pass', timeoutMilliseconds: 10_000, launcher, preparedFacts: prepared.facts, configuration, adapterIdentity, capture: candidate.capture, signing, startedRuns}));
    scenarios.push(await scenario({root, name: 'fail', timeoutMilliseconds: 10_000, launcher, preparedFacts: prepared.facts, configuration, adapterIdentity, capture: candidate.capture, signing, startedRuns}));
    scenarios.push(await scenario({root, name: 'timeout', timeoutMilliseconds: 750, launcher, preparedFacts: prepared.facts, configuration, adapterIdentity, capture: candidate.capture, signing, startedRuns}));
    validatePilotScenarioOutcomes(scenarios);
    const configEntries = await readdir(configRoot);
    if (configEntries.length !== 0) throw new Error('docker-pilot.config-residue');
    await proveAllJournalsTerminal(root);
    if (!await inspectPilotCleanupState(root, configRoot, startedRuns)) throw new Error('docker-pilot.residue');
    return {version: '1', status: 'completed', scenarios};
  } catch (error) {
    const safeCodes = new Set(['docker-pilot.residue', 'docker-pilot.config-residue', 'docker-pilot.journal-incomplete', 'docker-pilot.outcome-invalid']);
    removeRoot = root === null || configRoot === null || await inspectPilotCleanupState(root, configRoot, startedRuns);
    const result = blocker(safeCodes.has(error?.message) ? error.message : 'docker-pilot.prerequisite-or-run-failed');
    return removeRoot ? result : {...result, retainedResidueHandle: basename(root)};
  } finally {
    if (root !== null && removeRoot) await rm(root, {recursive: true, force: true});
  }
}

export {requiredEnvironment as inspectDockerPilotRequest};
