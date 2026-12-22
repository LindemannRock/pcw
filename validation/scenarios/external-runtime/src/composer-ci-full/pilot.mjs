/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash, generateKeyPairSync} from 'node:crypto';
import {cp, mkdir, mkdtemp, realpath, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, join, resolve} from 'node:path';

import {keyIdFromPublicKey, publicKeyRecordFromKey} from '@proof-carrying-workflows/authenticated-provenance/keys';
import {acquireDockerLauncher} from '@proof-carrying-workflows/docker-engine-adapter/acquisition';
import {prepareDockerRuntime} from '@proof-carrying-workflows/docker-engine-adapter/adapter';
import {validateGuestToolManifest} from '@proof-carrying-workflows/docker-engine-adapter/contracts';
import {computeReadOnlyInputTreeDigest} from '@proof-carrying-workflows/docker-engine-adapter/input-inspection';
import {runDockerRunnerPrivateNetwork} from '@proof-carrying-workflows/docker-engine-adapter/runner-private-network';
import {captureGitWorktreeTransition} from '@proof-carrying-workflows/git-adapter';
import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';
import {
  buildRunnerPrivateNetworkEnvelope,
  buildRunnerPrivateNetworkObservation,
  computeRunnerPrivateNetworkAuthorityDigest,
  computeRunnerPrivateNetworkPlanDigest,
  computeRunnerPrivateNetworkTrustPolicyDigest,
  deriveRunnerPrivateNetworkAuthority,
} from '@proof-carrying-workflows/runner-private-network-profile';
import {createRunnerPrivateNetworkAttestation} from '@proof-carrying-workflows/runner-private-network-profile/signing';
import {verifyRunnerPrivateNetworkEnvelope} from '@proof-carrying-workflows/runner-private-network-profile/verification';

import {composerCiPilotSupport} from '../composer-ci/pilot.mjs';

const DIGEST = /^sha256:[0-9a-f]{64}$/u;
const REVISION = /^[0-9a-f]{40}$/u;
const {sha, readAnchoredFile, requireCleanExactRepository, cloneExact, environmentForComposer} = composerCiPilotSupport;

function portableDigest(value) { return `sha256:${createHash('sha256').update(stableStringify(canonicalize(value)), 'utf8').digest('hex')}`; }
function blocker(code, extra = {}) { return Object.freeze({version: '1', status: 'blocked', code, ...extra}); }
function absolute(value) { return typeof value === 'string' && value.startsWith('/') && value !== '/' && resolve(value) === value; }

export function inspectComposerCiFullPilotRequest(environment = {}) {
  if (environment.PCW_COMPOSER_CI_FULL_PILOT !== '1') return blocker('composer-ci-full-pilot.opt-in-required');
  for (const name of ['PCW_DOCKER_LAUNCHER', 'PCW_DOCKER_GUEST_MANIFEST', 'PCW_PLUGIN_REPOSITORY', 'PCW_VENDOR_PATH', 'PCW_BASE_REPOSITORY', 'PCW_LOGGING_REPOSITORY']) {
    if (!absolute(environment[name])) return blocker('composer-ci-full-pilot.path-anchor-required');
  }
  for (const name of ['PCW_DOCKER_LAUNCHER_DIGEST', 'PCW_DOCKER_IMAGE_ID', 'PCW_DOCKER_GUEST_MANIFEST_DIGEST', 'PCW_DATABASE_IMAGE_ID', 'PCW_DATABASE_TOOL_DIGEST']) {
    if (!DIGEST.test(environment[name] ?? '')) return blocker('composer-ci-full-pilot.digest-anchor-required');
  }
  for (const name of ['PCW_PLUGIN_REVISION', 'PCW_BASE_REVISION', 'PCW_LOGGING_REVISION']) {
    if (!REVISION.test(environment[name] ?? '')) return blocker('composer-ci-full-pilot.revision-anchor-required');
  }
  for (const name of ['PCW_DOCKER_PLATFORM', 'PCW_DATABASE_PLATFORM']) {
    if (!['amd64', 'arm64'].includes(environment[name])) return blocker('composer-ci-full-pilot.platform-anchor-required');
  }
  return null;
}

function signingFixture() {
  const {privateKey, publicKey} = generateKeyPairSync('ed25519');
  const keyId = keyIdFromPublicKey(publicKey);
  const policy = {version: '1', format: 'proof-carrying-workflows.runner-private-network-trust-policy', id: 'composer-ci-full-pilot-policy', generation: 1, keys: [{keyId, algorithm: 'ed25519', publicKey: publicKeyRecordFromKey(publicKey), roles: ['runner-private-network-runner'], status: 'active'}]};
  return {privateKey, policy, digest: computeRunnerPrivateNetworkTrustPolicyDigest(policy)};
}

export async function runComposerCiFullPilot(environment = process.env, options = {}) {
  const missing = inspectComposerCiFullPilotRequest(environment);
  if (missing !== null) return missing;
  let root = null; let runtimeRoot = null; let executed = null; let safeToRemove = false; let phase = 'anchors';
  try {
    const manifestBytes = await readAnchoredFile(environment.PCW_DOCKER_GUEST_MANIFEST, environment.PCW_DOCKER_GUEST_MANIFEST_DIGEST);
    const guestToolManifest = validateGuestToolManifest(JSON.parse(manifestBytes.toString('utf8')));
    const php = guestToolManifest.tools.find(({id}) => id === 'php');
    const composer = guestToolManifest.tools.find(({id}) => id === 'composer');
    if (guestToolManifest.imageContentId !== environment.PCW_DOCKER_IMAGE_ID || php === undefined || composer === undefined) return blocker('composer-ci-full-pilot.guest-anchor-invalid');

    phase = 'inputs';
    root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-composer-ci-full.')));
    const inputs = join(root, 'inputs'); await mkdir(inputs, {mode: 0o700});
    const candidate = join(inputs, 'candidate'); const base = join(inputs, 'base'); const logging = join(inputs, 'logging'); const vendor = join(inputs, 'vendor');
    await cloneExact(environment.PCW_PLUGIN_REPOSITORY, environment.PCW_PLUGIN_REVISION, candidate);
    await cloneExact(environment.PCW_BASE_REPOSITORY, environment.PCW_BASE_REVISION, base);
    await cloneExact(environment.PCW_LOGGING_REPOSITORY, environment.PCW_LOGGING_REVISION, logging);
    await cp(environment.PCW_VENDOR_PATH, vendor, {recursive: true, dereference: false, preserveTimestamps: true, verbatimSymlinks: true});
    const [candidateTree, vendorTree, baseTree, loggingTree] = await Promise.all([candidate, vendor, base, logging].map(computeReadOnlyInputTreeDigest));
    const capture = await captureGitWorktreeTransition({repositoryPath: candidate, baselineRevision: 'HEAD'});

    phase = 'runtime-preparation';
    const cacheDirectory = join(root, 'cache'); const inspectionConfig = join(root, 'inspection-config'); await mkdir(inspectionConfig, {mode: 0o700});
    const launcher = await acquireDockerLauncher({sourcePath: environment.PCW_DOCKER_LAUNCHER, cacheDirectory});
    if (launcher.contentDigest !== environment.PCW_DOCKER_LAUNCHER_DIGEST) return blocker('composer-ci-full-pilot.launcher-anchor-mismatch');
    const prepared = await prepareDockerRuntime({launcher, configuration: {version: '1', endpoint: 'unix:///var/run/docker.sock', cacheDirectory, configRoot: inspectionConfig, repositoryPath: candidate, baselineRevision: 'HEAD', uid: process.getuid(), gid: process.getgid(), guestToolManifest}});
    if (prepared.facts.platform.architecture !== environment.PCW_DOCKER_PLATFORM) return blocker('composer-ci-full-pilot.platform-mismatch');
    const adapterPath = join(root, 'adapter.identity'); const adapterBytes = Buffer.from('proof-carrying-workflows/docker-engine-adapter@0.1.0:runner-private-network-v1\n');
    await writeFile(adapterPath, adapterBytes, {mode: 0o400});
    const challenge = 'challenge:composer-ci-full-private-network-0001';
    const rows = [
      {id: 'candidate', kind: 'candidate', sourcePath: candidate, contentDigest: candidateTree.contentDigest, targetPath: '/workspace/plugins/redirect-manager', mountKind: 'candidate'},
      {id: 'vendor', kind: 'shared-dependency', sourcePath: vendor, contentDigest: vendorTree.contentDigest, targetPath: '/workspace/vendor', mountKind: 'dependency'},
      {id: 'base', kind: 'shared-dependency', sourcePath: base, contentDigest: baseTree.contentDigest, targetPath: '/workspace/plugins/base', mountKind: 'dependency'},
      {id: 'logging', kind: 'shared-dependency', sourcePath: logging, contentDigest: loggingTree.contentDigest, targetPath: '/workspace/plugins/logging-library', mountKind: 'dependency'},
    ];
    const applicationTemplate = {
      version: '2', format: 'proof-carrying-workflows.external-runtime-plan', id: 'composer-ci-full-application-template', challenge,
      adapter: {id: 'docker-engine-adapter', version: '0.1.0', executablePath: adapterPath, contentDigest: sha(adapterBytes)},
      launcher: {id: prepared.facts.launcher.id, version: prepared.facts.launcher.version, executablePath: launcher.path, contentDigest: launcher.contentDigest},
      engine: {...prepared.facts.engine, endpoint: 'local'}, platform: prepared.facts.platform, image: prepared.facts.image,
      candidate: {baselineSnapshot: capture.repositoryState.baselineSnapshot, resultSnapshot: capture.repositoryState.resultSnapshot},
      checks: [{id: 'composer-ci-full', executable: {path: composer.path, contentDigest: composer.contentDigest, invocation: {mode: 'interpreter', interpreter: {toolchainId: php.id, path: php.path, contentDigest: php.contentDigest}}}, toolchainIds: [php.id, composer.id], arguments: ['--no-cache', 'ci:full', '--no-ansi'], environment: environmentForComposer(prepared.facts.imageEnvironment), targetExit: 0}],
      toolchain: guestToolManifest.tools.map(({id, contentDigest}) => ({id, contentDigest})),
      inputs: rows.map(({id, kind, sourcePath, contentDigest}) => ({id, kind, sourcePath, contentDigest})),
      mounts: rows.map(({id, sourcePath, targetPath, contentDigest, mountKind}) => ({id, kind: mountKind, inputId: id, sourcePath, targetPath, readOnly: true, contentDigest})),
      network: {mode: 'none', publishedPorts: []}, security: {user: 'non-root', noNewPrivileges: true, capabilities: 'drop-all', devices: [], secrets: [], hostSocket: false},
      resources: {cpuMillis: 4000, memoryBytes: 3_221_225_472, pids: 512, timeoutMilliseconds: 300_000, outputBytes: 8_388_608}, cleanup: {ownership: 'runner-ephemeral-only', resourceKinds: ['temp-config', 'container'], zeroResidueRequired: true},
    };
    const databaseEnvironment = {MYSQL_DATABASE: 'db', MYSQL_PASSWORD: 'db', MYSQL_ROOT_PASSWORD: 'root', MYSQL_USER: 'db'};
    const readinessArguments = ['ping', '-h', '127.0.0.1', '-uroot', '-proot', '--silent'];
    const plan = {
      version: '1', format: 'proof-carrying-workflows.runner-private-network-plan', id: 'composer-ci-full', challenge, applicationTemplate,
      database: {id: 'database', image: {contentId: environment.PCW_DATABASE_IMAGE_ID}, platform: {os: 'linux', architecture: environment.PCW_DATABASE_PLATFORM}, alias: 'db', environmentDigest: portableDigest(databaseEnvironment), readiness: {tool: {id: 'mysqladmin', contentDigest: environment.PCW_DATABASE_TOOL_DIGEST}, argumentsDigest: portableDigest(readinessArguments), intervalMilliseconds: 500, timeoutMilliseconds: 2000, retries: 120}, security: {privileged: false, capabilities: 'drop-all', devices: [], hostSocket: false, publishedPorts: []}, resources: {memoryBytes: 2_147_483_648, pids: 512}},
      network: {mode: 'runner-private', internal: true, egress: 'none', publishedPorts: [], aliases: ['db']}, cleanup: {ownership: 'runner-ephemeral-only', resources: ['application-container', 'database-container', 'network', 'temp-config'], zeroResidueRequired: true, crashRecovery: 'not-claimed'},
    };
    const signing = signingFixture();
    const authority = deriveRunnerPrivateNetworkAuthority(plan, {id: signing.policy.id, generation: signing.policy.generation, digest: signing.digest});
    const expectedPlanDigest = computeRunnerPrivateNetworkPlanDigest(plan); const expectedAuthorityDigest = computeRunnerPrivateNetworkAuthorityDigest(authority);

    phase = 'execution';
    runtimeRoot = join(root, 'runtime'); await mkdir(runtimeRoot, {mode: 0o700});
    executed = await runDockerRunnerPrivateNetwork({plan, authority, configuration: {endpoint: 'unix:///var/run/docker.sock', taskRoot: runtimeRoot, repositoryPath: candidate, baselineRevision: 'HEAD', launcher, uid: process.getuid(), gid: process.getgid(), database: {user: '999:999', uid: 999, gid: 999, dataBytes: 2_147_483_648, toolPath: '/usr/bin/mysqladmin', environment: databaseEnvironment, arguments: readinessArguments}}});
    if (executed.status !== 'completed') {
      const failure = new Error('runner-private-network execution failed');
      failure.code = executed.code;
      throw failure;
    }
    const observation = buildRunnerPrivateNetworkObservation({authority, evidenceArtifact: executed.evidenceArtifact, runtime: executed.runtime, cleanup: executed.cleanup});
    const attestation = createRunnerPrivateNetworkAttestation({authority, observation, trustPolicy: signing.policy, expectedTrustPolicyDigest: signing.digest, privateKey: signing.privateKey});
    const envelope = buildRunnerPrivateNetworkEnvelope({authority, observation, attestation});
    const verification = verifyRunnerPrivateNetworkEnvelope(envelope, {plan, authority, expectedPlanDigest, expectedAuthorityDigest, trustPolicy: signing.policy, expectedTrustPolicyDigest: signing.digest});
    if (!verification.valid || verification.classification !== 'pass' || !verification.cleanupConfirmed) throw new Error('verification-failed');

    phase = 'retention';
    if (options.retainValidated !== undefined) {
      if (typeof options.retainValidated !== 'function') throw new Error('retention-invalid');
      await options.retainValidated({
        runtime: {envelope, plan, authority, expectedPlanDigest, expectedAuthorityDigest, trustPolicy: signing.policy, expectedTrustPolicyDigest: signing.digest},
        inputs: rows.map(({id, contentDigest: digest}) => ({id, digest})),
      });
    }

    phase = 'source-reinspection';
    await requireCleanExactRepository(environment.PCW_PLUGIN_REPOSITORY, environment.PCW_PLUGIN_REVISION);
    await requireCleanExactRepository(environment.PCW_BASE_REPOSITORY, environment.PCW_BASE_REVISION);
    await requireCleanExactRepository(environment.PCW_LOGGING_REPOSITORY, environment.PCW_LOGGING_REVISION);
    safeToRemove = (await readdir(runtimeRoot)).length === 0;
    if (!safeToRemove) throw new Error('residue');
    return Object.freeze({version: '1', status: 'completed', profile: 'runner-private-network', command: 'composer ci:full', classification: 'pass', network: 'internal-no-egress', publishedPorts: 0, serviceCount: 1, inputCount: rows.length, planDigest: expectedPlanDigest, authorityDigest: expectedAuthorityDigest, evidenceArtifactDigest: verification.evidenceArtifactDigest, observationDigest: verification.observationDigest, candidateSnapshot: plan.applicationTemplate.candidate.resultSnapshot, cleanupConfirmed: true, crashRecovery: 'not-claimed'});
  } catch (error) {
    if (root !== null && runtimeRoot === null) safeToRemove = true;
    if (root !== null && runtimeRoot !== null && executed?.cleanup?.state === 'confirmed') {
      safeToRemove = (await readdir(runtimeRoot).catch(() => ['unknown'])).length === 0;
    }
    const stableCause = typeof error?.code === 'string' && /^(?:runner-private-network|external-runtime|docker-engine)\.[a-z0-9.-]+$/u.test(error.code) ? error.code : null;
    return blocker(`composer-ci-full-pilot.${phase}-failed`, {...(stableCause === null ? {} : {cause: stableCause}), ...(root === null || safeToRemove ? {} : {retainedResidueHandle: basename(root)})});
  } finally {
    if (root !== null && safeToRemove) await rm(root, {recursive: true, force: true});
  }
}
