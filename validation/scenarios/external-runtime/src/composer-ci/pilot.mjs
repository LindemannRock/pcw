/** @copyright Copyright (c) 2026 LindemannRock */
import {execFile} from 'node:child_process';
import {createHash, generateKeyPairSync} from 'node:crypto';
import {cp, lstat, mkdir, mkdtemp, open, readFile, realpath, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, join, resolve} from 'node:path';
import {promisify} from 'node:util';

import {keyIdFromPublicKey, publicKeyRecordFromKey} from '@proof-carrying-workflows/authenticated-provenance';
import {computeExternalRuntimeTrustPolicyDigest} from '@proof-carrying-workflows/authenticated-provenance/runtime-v2';
import {acquireDockerLauncher} from '@proof-carrying-workflows/docker-engine-adapter/acquisition';
import {DockerEngineAdapter, prepareDockerRuntime} from '@proof-carrying-workflows/docker-engine-adapter/adapter';
import {validateGuestToolManifest} from '@proof-carrying-workflows/docker-engine-adapter/contracts';
import {computeReadOnlyInputTreeDigest} from '@proof-carrying-workflows/docker-engine-adapter/input-inspection';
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
const REVISION = /^[0-9a-f]{40}$/u;
const SAFE_GIT_ENV = Object.freeze({
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', LANG: 'C', PATH: '/usr/bin:/bin',
});

function sha(bytes) { return `sha256:${createHash('sha256').update(bytes).digest('hex')}`; }
function blocker(code, extra = {}) { return Object.freeze({version: '1', status: 'blocked', code, ...extra}); }
function absolute(value) { return typeof value === 'string' && value.startsWith('/') && value !== '/' && resolve(value) === value; }

export function inspectComposerCiPilotRequest(environment = {}) {
  if (environment.PCW_COMPOSER_CI_PILOT !== '1') return blocker('composer-ci-pilot.opt-in-required');
  const paths = ['PCW_DOCKER_LAUNCHER', 'PCW_DOCKER_GUEST_MANIFEST', 'PCW_PLUGIN_REPOSITORY', 'PCW_VENDOR_PATH', 'PCW_BASE_REPOSITORY', 'PCW_LOGGING_REPOSITORY'];
  if (paths.some((name) => !absolute(environment[name]))) return blocker('composer-ci-pilot.path-anchor-required');
  const digests = ['PCW_DOCKER_LAUNCHER_DIGEST', 'PCW_DOCKER_IMAGE_ID', 'PCW_DOCKER_GUEST_MANIFEST_DIGEST'];
  if (digests.some((name) => typeof environment[name] !== 'string' || !DIGEST.test(environment[name]))) return blocker('composer-ci-pilot.digest-anchor-required');
  const revisions = ['PCW_PLUGIN_REVISION', 'PCW_BASE_REVISION', 'PCW_LOGGING_REVISION'];
  if (revisions.some((name) => typeof environment[name] !== 'string' || !REVISION.test(environment[name]))) return blocker('composer-ci-pilot.revision-anchor-required');
  if (!['amd64', 'arm64'].includes(environment.PCW_DOCKER_PLATFORM)) return blocker('composer-ci-pilot.platform-anchor-required');
  return null;
}

async function readAnchoredFile(path, expectedDigest, maximumBytes = 1024 * 1024) {
  const metadata = await lstat(path);
  if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > maximumBytes || await realpath(path) !== path) throw new Error('composer-ci-pilot.anchor-invalid');
  const handle = await open(path, 'r');
  try {
    const bytes = await handle.readFile();
    if (sha(bytes) !== expectedDigest) throw new Error('composer-ci-pilot.anchor-invalid');
    return bytes;
  } finally { await handle.close(); }
}

async function git(repositoryPath, arguments_) {
  const result = await execFileAsync('/usr/bin/git', ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.file.allow=always', ...arguments_], {
    cwd: repositoryPath, env: SAFE_GIT_ENV, encoding: 'utf8', maxBuffer: 1024 * 1024,
  });
  return result.stdout.trim();
}

async function requireCleanExactRepository(repositoryPath, revision) {
  if (await realpath(repositoryPath) !== repositoryPath || await git(repositoryPath, ['rev-parse', 'HEAD']) !== revision ||
    await git(repositoryPath, ['status', '--porcelain=v1', '--untracked-files=all']) !== '') throw new Error('composer-ci-pilot.source-invalid');
}

async function cloneExact(source, revision, destination) {
  await requireCleanExactRepository(source, revision);
  await git(dirname(destination), ['clone', '--quiet', '--no-local', '--no-checkout', '--', source, destination]);
  await git(destination, ['checkout', '--quiet', '--detach', revision]);
  await git(destination, ['remote', 'remove', 'origin']);
  if (await git(destination, ['rev-parse', 'HEAD']) !== revision || await git(destination, ['status', '--porcelain=v1', '--untracked-files=all']) !== '') {
    throw new Error('composer-ci-pilot.clone-invalid');
  }
}

function dirname(path) { return path.slice(0, path.lastIndexOf('/')) || '/'; }

function signingFixture() {
  const {privateKey, publicKey} = generateKeyPairSync('ed25519');
  const keyId = keyIdFromPublicKey(publicKey);
  const runtimeTrustPolicy = {version: '2', format: 'proof-carrying-workflows.external-runtime-runner-trust-policy', id: 'composer-ci-pilot-policy', generation: 1, keys: [{keyId, algorithm: 'ed25519', publicKey: publicKeyRecordFromKey(publicKey), roles: ['external-runtime-runner'], status: 'active'}]};
  return {privateKey, runtimeTrustPolicy, expectedRuntimeTrustPolicyDigest: computeExternalRuntimeTrustPolicyDigest(runtimeTrustPolicy)};
}

function environmentForComposer(imageEnvironment) {
  return Object.freeze({...imageEnvironment,
    PATH: `/workspace/vendor/bin:${imageEnvironment.PATH}`,
    COMPOSER_CACHE_DIR: '/tmp/composer-cache',
    XHPROF_OUTPUT_DIR: '/tmp/xhprof',
  });
}

async function terminalJournal(journalDirectory) {
  const names = await readdir(journalDirectory);
  if (names.length !== 1) return false;
  const events = (await readFile(join(journalDirectory, names[0]), 'utf8')).trim().split('\n').map(JSON.parse);
  return events.at(-1)?.transition === 'run-completed';
}

async function safeToRemove(root, configRoot, adapter, challenge, journalDirectory) {
  try {
    return (await readdir(configRoot)).length === 0 &&
      (await adapter.inventory({challenge, ownershipLabel: `pcw-external-runtime:${challenge}`})).length === 0 &&
      await terminalJournal(journalDirectory);
  } catch { return false; }
}

export async function runComposerCiPilot(environment = process.env) {
  const missing = inspectComposerCiPilotRequest(environment);
  if (missing !== null) return missing;
  let root = null; let removeRoot = false; let adapter = null; let challenge = null; let configRoot = null; let journalDirectory = null; let phase = 'anchors';
  try {
    const manifestBytes = await readAnchoredFile(environment.PCW_DOCKER_GUEST_MANIFEST, environment.PCW_DOCKER_GUEST_MANIFEST_DIGEST);
    const guestToolManifest = validateGuestToolManifest(JSON.parse(manifestBytes.toString('utf8')));
    if (guestToolManifest.imageContentId !== environment.PCW_DOCKER_IMAGE_ID ||
      !guestToolManifest.tools.some(({id}) => id === 'php') || !guestToolManifest.tools.some(({id}) => id === 'composer')) {
      return blocker('composer-ci-pilot.guest-anchor-invalid');
    }
    phase = 'inputs';
    root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-composer-ci.')));
    const inputsRoot = join(root, 'inputs'); await mkdir(inputsRoot, {mode: 0o700});
    const candidate = join(inputsRoot, 'candidate'); const base = join(inputsRoot, 'base'); const logging = join(inputsRoot, 'logging');
    await cloneExact(environment.PCW_PLUGIN_REPOSITORY, environment.PCW_PLUGIN_REVISION, candidate);
    await cloneExact(environment.PCW_BASE_REPOSITORY, environment.PCW_BASE_REVISION, base);
    await cloneExact(environment.PCW_LOGGING_REPOSITORY, environment.PCW_LOGGING_REVISION, logging);
    const vendor = join(inputsRoot, 'vendor');
    await cp(environment.PCW_VENDOR_PATH, vendor, {recursive: true, dereference: false, preserveTimestamps: true, verbatimSymlinks: true});
    const [candidateTree, vendorTree, baseTree, loggingTree] = await Promise.all([
      computeReadOnlyInputTreeDigest(candidate), computeReadOnlyInputTreeDigest(vendor),
      computeReadOnlyInputTreeDigest(base), computeReadOnlyInputTreeDigest(logging),
    ]);
    const capture = await captureGitWorktreeTransition({repositoryPath: candidate, baselineRevision: 'HEAD'});
    phase = 'runtime-preparation';
    const cacheDirectory = join(root, 'cache'); configRoot = join(root, 'docker-config'); await mkdir(configRoot, {mode: 0o700});
    const launcher = await acquireDockerLauncher({sourcePath: environment.PCW_DOCKER_LAUNCHER, cacheDirectory});
    if (launcher.contentDigest !== environment.PCW_DOCKER_LAUNCHER_DIGEST) return blocker('composer-ci-pilot.launcher-anchor-mismatch');
    const configuration = {version: '1', endpoint: 'unix:///var/run/docker.sock', cacheDirectory, configRoot, repositoryPath: candidate, baselineRevision: 'HEAD', uid: process.getuid(), gid: process.getgid(), guestToolManifest};
    const prepared = await prepareDockerRuntime({launcher, configuration});
    if (prepared.facts.platform.architecture !== environment.PCW_DOCKER_PLATFORM) return blocker('composer-ci-pilot.platform-mismatch');
    const adapterDescriptorPath = join(root, 'docker-adapter.identity');
    const adapterDescriptor = Buffer.from('proof-carrying-workflows/docker-engine-adapter@0.1.0:composer-ci-v1\n');
    await writeFile(adapterDescriptorPath, adapterDescriptor, {mode: 0o400});
    const adapterIdentity = {id: 'docker-engine-adapter', version: '0.1.0', executablePath: adapterDescriptorPath, contentDigest: sha(adapterDescriptor)};
    const php = guestToolManifest.tools.find(({id}) => id === 'php');
    const composer = guestToolManifest.tools.find(({id}) => id === 'composer');
    challenge = 'challenge:composer-ci-network-none-0001';
    const inputRows = [
      {id: 'candidate', kind: 'candidate', sourcePath: candidate, contentDigest: candidateTree.contentDigest, targetPath: '/workspace/plugins/redirect-manager', mountKind: 'candidate'},
      {id: 'vendor', kind: 'shared-dependency', sourcePath: vendor, contentDigest: vendorTree.contentDigest, targetPath: '/workspace/vendor', mountKind: 'dependency'},
      {id: 'base', kind: 'shared-dependency', sourcePath: base, contentDigest: baseTree.contentDigest, targetPath: '/workspace/plugins/base', mountKind: 'dependency'},
      {id: 'logging', kind: 'shared-dependency', sourcePath: logging, contentDigest: loggingTree.contentDigest, targetPath: '/workspace/plugins/logging-library', mountKind: 'dependency'},
    ];
    const plan = {
      version: '2', format: 'proof-carrying-workflows.external-runtime-plan', id: 'composer-ci-network-none', challenge,
      adapter: adapterIdentity,
      launcher: {id: prepared.facts.launcher.id, version: prepared.facts.launcher.version, executablePath: launcher.path, contentDigest: launcher.contentDigest},
      engine: {...prepared.facts.engine, endpoint: 'local'}, platform: prepared.facts.platform, image: prepared.facts.image,
      candidate: {baselineSnapshot: capture.repositoryState.baselineSnapshot, resultSnapshot: capture.repositoryState.resultSnapshot},
      checks: [{id: 'composer-ci', executable: {path: composer.path, contentDigest: composer.contentDigest, invocation: {mode: 'interpreter', interpreter: {toolchainId: php.id, path: php.path, contentDigest: php.contentDigest}}}, toolchainIds: [php.id, composer.id], arguments: ['--no-cache', 'ci', '--no-ansi'], environment: environmentForComposer(prepared.facts.imageEnvironment), targetExit: 0}],
      toolchain: guestToolManifest.tools.map(({id, contentDigest}) => ({id, contentDigest})),
      inputs: inputRows.map(({id, kind, sourcePath, contentDigest}) => ({id, kind, sourcePath, contentDigest})),
      mounts: inputRows.map(({id, sourcePath, targetPath, contentDigest, mountKind}) => ({id, kind: mountKind, inputId: id, sourcePath, targetPath, readOnly: true, contentDigest})),
      network: {mode: 'none', publishedPorts: []}, security: {user: 'non-root', noNewPrivileges: true, capabilities: 'drop-all', devices: [], secrets: [], hostSocket: false},
      resources: {cpuMillis: 4000, memoryBytes: 3_221_225_472, pids: 512, timeoutMilliseconds: 180_000, outputBytes: 4_194_304},
      cleanup: {ownership: 'runner-ephemeral-only', resourceKinds: ['temp-config', 'container'], zeroResidueRequired: true},
    };
    const signing = signingFixture();
    const expectedPlanDigest = computeExternalRuntimePlanDigest(plan);
    const authority = deriveExternalRuntimeAuthority(plan, {id: signing.runtimeTrustPolicy.id, generation: signing.runtimeTrustPolicy.generation, digest: signing.expectedRuntimeTrustPolicyDigest});
    const expectedAuthorityDigest = computeExternalRuntimeAuthorityDigest(authority);
    adapter = new DockerEngineAdapter({adapterIdentity, launcher, preparedFacts: prepared.facts, configuration, plan, authority});
    journalDirectory = join(root, 'journal');
    phase = 'execution';
    const result = await runExternalRuntime({plan, authority, expectedPlanDigest, expectedAuthorityDigest, runtimeTrustPolicy: signing.runtimeTrustPolicy, expectedRuntimeTrustPolicyDigest: signing.expectedRuntimeTrustPolicyDigest, privateKey: signing.privateKey, adapter, journalDirectory, signal: null});
    if (result.status !== 'completed') throw new Error(result.code ?? 'composer-ci-pilot.runner-failure');
    const verification = verifyExternalRuntimeEvidenceEnvelope(result.envelope, {authority, expectedAuthorityDigest, expectedPlanDigest, runtimeTrustPolicy: signing.runtimeTrustPolicy, expectedRuntimeTrustPolicyDigest: signing.expectedRuntimeTrustPolicyDigest, plan});
    if (verification.evidenceRecords[0].result !== 'pass') throw new Error('composer-ci-pilot.check-failed');
    phase = 'source-reinspection';
    await requireCleanExactRepository(environment.PCW_PLUGIN_REPOSITORY, environment.PCW_PLUGIN_REVISION);
    await requireCleanExactRepository(environment.PCW_BASE_REPOSITORY, environment.PCW_BASE_REVISION);
    await requireCleanExactRepository(environment.PCW_LOGGING_REPOSITORY, environment.PCW_LOGGING_REVISION);
    removeRoot = await safeToRemove(root, configRoot, adapter, challenge, journalDirectory);
    if (!removeRoot) throw new Error('composer-ci-pilot.residue');
    return Object.freeze({
      version: '1', status: 'completed', profile: 'single-container-network-none', command: 'composer ci',
      classification: 'pass', network: 'none', inputCount: inputRows.length,
      planDigest: expectedPlanDigest, authorityDigest: expectedAuthorityDigest,
      evidenceArtifactDigest: result.envelope.evidenceArtifact.integrity.digest,
      observationDigest: result.envelope.observation.integrity.digest,
      candidateSnapshot: plan.candidate.resultSnapshot,
      cleanupConfirmed: true,
    });
  } catch (error) {
    if (root !== null && adapter !== null && challenge !== null && configRoot !== null && journalDirectory !== null) {
      removeRoot = await safeToRemove(root, configRoot, adapter, challenge, journalDirectory);
    }
    const safe = new Set(['composer-ci-pilot.check-failed', 'composer-ci-pilot.residue']);
    const code = safe.has(error?.message) ? error.message : `composer-ci-pilot.${phase}-failed`;
    return blocker(code, removeRoot || root === null ? {} : {retainedResidueHandle: basename(root)});
  } finally {
    if (root !== null && removeRoot) await rm(root, {recursive: true, force: true});
  }
}

export const composerCiPilotSupport = Object.freeze({
  sha,
  readAnchoredFile,
  requireCleanExactRepository,
  cloneExact,
  environmentForComposer,
});
