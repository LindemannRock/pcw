/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstat, mkdir, mkdtemp, realpath, readdir, rm, unlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';

import {acquireDockerLauncher} from '@proof-carrying-workflows/docker-engine-adapter/acquisition';
import {DockerEngineAdapter, prepareDockerRuntime} from '@proof-carrying-workflows/docker-engine-adapter/adapter';
import {computeReadOnlyInputTreeDigest} from '@proof-carrying-workflows/docker-engine-adapter/input-inspection';
import {
  computeExternalRuntimeAuthorityDigest,
  computeExternalRuntimePlanDigest,
  deriveExternalRuntimeAuthority,
} from '@proof-carrying-workflows/external-runtime';
import {runExternalRuntime} from '@proof-carrying-workflows/external-runtime/supervisor';
import {verifyExternalRuntimeEvidenceEnvelope} from '@proof-carrying-workflows/external-runtime/verification';
import {captureGitWorktreeTransition} from '@proof-carrying-workflows/git-adapter';
import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';

import {createFakeRuntimeFixture} from '../src/index.mjs';

const execFileAsync = promisify(execFile);
const byteDigest = (value) => `sha256:${createHash('sha256').update(value).digest('hex')}`;
const valueDigest = (value) => byteDigest(Buffer.from(stableStringify(canonicalize(value)), 'utf8'));

test('Docker adapter completes a supervisor pass with genuine v1 evidence and zero final inventory', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-docker-adapter-e2e.')));
  try {
    const candidate = join(root, 'candidate'); await mkdir(candidate);
    const checkBytes = Buffer.from("process.stdout.write('guest-check\\n');\n");
    await writeFile(join(candidate, 'check.mjs'), checkBytes);
    await execFileAsync('git', ['init', '--quiet'], {cwd: candidate});
    await execFileAsync('git', ['config', 'user.email', 'pcw@example.invalid'], {cwd: candidate});
    await execFileAsync('git', ['config', 'user.name', 'PCW Docker Fixture'], {cwd: candidate});
    await execFileAsync('git', ['add', '.'], {cwd: candidate});
    await execFileAsync('git', ['commit', '--quiet', '-m', 'fixture'], {cwd: candidate});
    const capture = await captureGitWorktreeTransition({repositoryPath: candidate, baselineRevision: 'HEAD'});

    const launcherSource = join(root, 'docker-source');
    await writeFile(launcherSource, `#!${process.execPath}\nrequire('node:fs').writeFileSync(require('node:path').resolve(process.env.DOCKER_CONFIG, '..', 'attached.marker'), 'done');\nprocess.stdout.write('attached\\n');\n`);
    const launcher = await acquireDockerLauncher({sourcePath: launcherSource, cacheDirectory: join(root, 'cache')});
    const imageId = `sha256:${'a'.repeat(64)}`;
    const manifestPreimage = {version: '1', format: 'proof-carrying-workflows.docker-guest-tool-manifest', imageContentId: imageId, tools: [{id: 'node', path: '/usr/local/bin/node', contentDigest: `sha256:${'b'.repeat(64)}`}]};
    const guestToolManifest = {...manifestPreimage, integrity: {algorithm: 'sha256', preimageFormat: 'proof-carrying-workflows.docker-guest-tool-manifest-content', digest: valueDigest(manifestPreimage)}};
    const configRoot = join(root, 'config'); await mkdir(configRoot, {mode: 0o700});
    const configuration = {version: '1', endpoint: 'unix:///var/run/docker.sock', cacheDirectory: join(root, 'cache'), configRoot, repositoryPath: candidate, baselineRevision: 'HEAD', uid: 65532, gid: 65532, guestToolManifest};

    let present = false; let state = 'created';
    let activePlan = null;
    const run = async (_file, args) => {
      const command = args.join(' ');
      if (command === 'version --format {{json .}}') return {exitCode: 0, stdout: JSON.stringify({Client: {Version: '27.0.1'}, Server: {Version: '27.0.1', ApiVersion: '1.46', Os: 'linux', Arch: 'arm64'}}), stderr: ''};
      if (command === 'info --format {{json .}}') return {exitCode: 0, stdout: JSON.stringify({ID: 'fake-real-daemon', DefaultRuntime: 'runc', Runtimes: {runc: {}}, Driver: 'overlay2', KernelVersion: '6.8', OperatingSystem: 'Synthetic Linux', SecurityOptions: ['name=seccomp']}), stderr: ''};
      if (command === `image inspect ${imageId}`) return {exitCode: 0, stdout: JSON.stringify([{Id: imageId, Os: 'linux', Architecture: 'arm64', Config: {Env: []}}]), stderr: ''};
      if (args[0] === 'container' && args[1] === 'ls') return {exitCode: 0, stdout: present ? 'cid\n' : '', stderr: ''};
      if (args[0] === 'container' && args[1] === 'create') { present = true; state = 'created'; return {exitCode: 0, stdout: 'cid\n', stderr: ''}; }
      if (args[0] === 'container' && args[1] === 'inspect' && args[2] === '--format') return {exitCode: 0, stdout: `${state === 'running'}\n`, stderr: ''};
      if (args[0] === 'container' && args[1] === 'inspect') {
        const marker = join(configRoot, 'attached.marker');
        if (await lstat(marker).then(() => true, () => false)) { await unlink(marker); state = 'exited'; }
        const check = activePlan.checks[0]; const mount = activePlan.mounts[0];
        return {exitCode: 0, stderr: '', stdout: JSON.stringify([{Id: 'cid', Name: `/${args.at(-1)}`, Image: imageId, Config: {Labels: {'pcw.external-runtime.challenge': activePlan.challenge, 'pcw.external-runtime.owner': 'proof-carrying-workflows'}, User: '65532:65532', Hostname: 'pcw-runner', StopSignal: 'SIGTERM', Healthcheck: {Test: ['NONE']}, WorkingDir: mount.targetPath, Entrypoint: [check.executable.invocation.interpreter.path], Cmd: [check.executable.path], Env: [], AttachStdin: false, OpenStdin: false, StdinOnce: false, Tty: false}, HostConfig: {NetworkMode: 'none', ReadonlyRootfs: true, Tmpfs: {'/tmp': 'rw,noexec,nosuid,nodev,size=536870912,mode=1777'}, Privileged: false, CapDrop: ['ALL'], CapAdd: [], SecurityOpt: ['no-new-privileges:true'], Devices: [], PortBindings: {}, RestartPolicy: {Name: 'no', MaximumRetryCount: 0}, Memory: activePlan.resources.memoryBytes, MemorySwap: activePlan.resources.memoryBytes, CpuPeriod: 100000, CpuQuota: activePlan.resources.cpuMillis * 100, PidsLimit: activePlan.resources.pids}, Mounts: [{Source: mount.sourcePath, Destination: mount.targetPath, RW: false}], State: {Status: state, Running: false, Restarting: false, OOMKilled: false, Dead: false, Error: '', ExitCode: 0}}])};
      }
      if (args[0] === 'container' && args[1] === 'wait') return {exitCode: 0, stdout: '0\n', stderr: ''};
      if (args[0] === 'container' && args[1] === 'rm') { present = false; return {exitCode: 0, stdout: '', stderr: ''}; }
      throw new Error(`unexpected fake Docker call: ${command}`);
    };
    const prepared = await prepareDockerRuntime({launcher, configuration, run});
    const descriptor = Buffer.from('docker-engine-adapter@0.1.0\n'); const descriptorPath = join(root, 'adapter.identity'); await writeFile(descriptorPath, descriptor, {mode: 0o400});
    const adapterIdentity = {id: 'docker-engine-adapter', version: '0.1.0', executablePath: descriptorPath, contentDigest: byteDigest(descriptor)};
    const signing = createFakeRuntimeFixture(join(root, 'signing'));
    const candidateTree = await computeReadOnlyInputTreeDigest(candidate);
    const plan = {
      version: '2', format: 'proof-carrying-workflows.external-runtime-plan', id: 'docker-adapter-e2e', challenge: 'challenge:docker-adapter-e2e-0001',
      adapter: adapterIdentity, launcher: {id: prepared.facts.launcher.id, version: prepared.facts.launcher.version, executablePath: launcher.path, contentDigest: launcher.contentDigest},
      engine: {...prepared.facts.engine, endpoint: 'local'}, platform: prepared.facts.platform, image: prepared.facts.image,
      candidate: {baselineSnapshot: capture.repositoryState.baselineSnapshot, resultSnapshot: capture.repositoryState.resultSnapshot},
      checks: [{id: 'quality', executable: {path: '/workspace/candidate/check.mjs', contentDigest: byteDigest(checkBytes), invocation: {mode: 'interpreter', interpreter: {toolchainId: 'node', path: '/usr/local/bin/node', contentDigest: manifestPreimage.tools[0].contentDigest}}}, toolchainIds: ['node'], arguments: [], environment: {}, targetExit: 0}],
      toolchain: [{id: 'node', contentDigest: manifestPreimage.tools[0].contentDigest}],
      inputs: [{id: 'candidate', kind: 'candidate', sourcePath: candidate, contentDigest: candidateTree.contentDigest}],
      mounts: [{id: 'candidate', kind: 'candidate', inputId: 'candidate', sourcePath: candidate, targetPath: '/workspace/candidate', readOnly: true, contentDigest: candidateTree.contentDigest}],
      network: {mode: 'none', publishedPorts: []}, security: {user: 'non-root', noNewPrivileges: true, capabilities: 'drop-all', devices: [], secrets: [], hostSocket: false},
      resources: {cpuMillis: 500, memoryBytes: 134217728, pids: 64, timeoutMilliseconds: 5000, outputBytes: 65536}, cleanup: {ownership: 'runner-ephemeral-only', resourceKinds: ['temp-config', 'container'], zeroResidueRequired: true},
    };
    activePlan = plan;
    const expectedPlanDigest = computeExternalRuntimePlanDigest(plan);
    const authority = deriveExternalRuntimeAuthority(plan, {id: signing.runtimeTrustPolicy.id, generation: signing.runtimeTrustPolicy.generation, digest: signing.expectedRuntimeTrustPolicyDigest});
    const expectedAuthorityDigest = computeExternalRuntimeAuthorityDigest(authority);
    const adapter = new DockerEngineAdapter({adapterIdentity, launcher, preparedFacts: prepared.facts, configuration, plan, authority, run});
    const result = await runExternalRuntime({plan, authority, expectedPlanDigest, expectedAuthorityDigest, runtimeTrustPolicy: signing.runtimeTrustPolicy, expectedRuntimeTrustPolicyDigest: signing.expectedRuntimeTrustPolicyDigest, privateKey: signing.privateKey, adapter, journalDirectory: join(root, 'journal'), signal: null});
    assert.equal(result.status, 'completed');
    assert.equal(verifyExternalRuntimeEvidenceEnvelope(result.envelope, {authority, expectedAuthorityDigest, expectedPlanDigest, runtimeTrustPolicy: signing.runtimeTrustPolicy, expectedRuntimeTrustPolicyDigest: signing.expectedRuntimeTrustPolicyDigest, plan}).evidenceRecords[0].result, 'pass');
    assert.deepEqual(await adapter.inventory({challenge: plan.challenge, ownershipLabel: `pcw-external-runtime:${plan.challenge}`}), []);
    assert.equal(present, false); assert.deepEqual(await readdir(configRoot), []);
  } finally { await rm(root, {recursive: true, force: true}); }
});
