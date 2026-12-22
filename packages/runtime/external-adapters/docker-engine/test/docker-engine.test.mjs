/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {chmod, mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

import {stableStringify} from '@proof-carrying-workflows/kernel';
import {
  buildDockerContainerCreateArguments,
  buildDockerStartArguments,
  dockerOwnership,
  dockerProcessEnvironment,
  validateDockerAdapterConfiguration,
  validateGuestToolManifest,
} from '../src/index.mjs';
import {acquireDockerLauncher, verifyCachedDockerLauncher} from '../src/acquisition.mjs';
import {digestValue} from '../src/digests.mjs';
import {validateDockerContainerInspection} from '../src/inspection.mjs';
import {inspectDockerRuntime} from '../src/inspection.mjs';
import {DockerEngineAdapter, verifyCandidateExecutable} from '../src/adapter.mjs';
import {computeReadOnlyInputTreeDigest} from '../src/input-inspection.mjs';

const sha = (character) => `sha256:${character.repeat(64)}`;

function guestManifest(imageContentId = sha('a')) {
  const preimage = {version: '1', format: 'proof-carrying-workflows.docker-guest-tool-manifest', imageContentId, tools: [{id: 'node', path: '/usr/local/bin/node', contentDigest: sha('b')}]};
  return {...preimage, integrity: {algorithm: 'sha256', preimageFormat: 'proof-carrying-workflows.docker-guest-tool-manifest-content', digest: digestValue(preimage)}};
}

function configuration(root = '/private/tmp/pcw-docker') {
  return {version: '1', endpoint: 'unix:///var/run/docker.sock', cacheDirectory: `${root}/cache`, configRoot: `${root}/config`, repositoryPath: `${root}/candidate`, baselineRevision: 'HEAD', uid: 65532, gid: 65532, guestToolManifest: guestManifest()};
}

function plan() {
  return {
    version: '2', format: 'proof-carrying-workflows.external-runtime-plan', id: 'docker-pilot', challenge: 'challenge:docker-pilot-0001',
    adapter: {id: 'docker-engine', version: '0.1.0', executablePath: '/private/tmp/pcw-docker/adapter', contentDigest: sha('c')},
    launcher: {id: 'docker-cli', version: '1.0.0', executablePath: '/private/tmp/pcw-docker/cache/docker', contentDigest: sha('d')},
    engine: {id: 'docker-engine', version: '27.0.0', endpoint: 'local', contentDigest: sha('e')},
    platform: {os: 'linux', architecture: 'arm64'}, image: {contentId: sha('a')},
    candidate: {baselineSnapshot: 'snapshot:baseline', resultSnapshot: 'snapshot:baseline'},
    checks: [{id: 'quality', executable: {path: '/usr/local/bin/node', contentDigest: sha('b'), invocation: {mode: 'direct', interpreter: null}}, toolchainIds: ['node'], arguments: ['check.mjs'], environment: {CI: '1'}, targetExit: 0}],
    toolchain: [{id: 'node', contentDigest: sha('b')}],
    inputs: [{id: 'candidate', kind: 'candidate', sourcePath: '/private/tmp/pcw-docker/candidate', contentDigest: sha('f')}],
    mounts: [{id: 'candidate', kind: 'candidate', inputId: 'candidate', sourcePath: '/private/tmp/pcw-docker/candidate', targetPath: '/workspace/candidate', readOnly: true, contentDigest: sha('f')}],
    network: {mode: 'none', publishedPorts: []}, security: {user: 'non-root', noNewPrivileges: true, capabilities: 'drop-all', devices: [], secrets: [], hostSocket: false},
    resources: {cpuMillis: 500, memoryBytes: 134217728, pids: 64, timeoutMilliseconds: 10000, outputBytes: 1048576},
    cleanup: {ownership: 'runner-ephemeral-only', resourceKinds: ['temp-config', 'container'], zeroResidueRequired: true},
  };
}

test('pure contracts build an exact hardened create and attached start command', () => {
  const args = buildDockerContainerCreateArguments(plan(), configuration());
  assert.deepEqual(args.slice(0, 3), ['container', 'create', '--name']);
  for (const required of ['--pull', 'never', '--platform', 'linux/arm64', '--hostname', 'pcw-runner', '--restart', 'no', '--stop-signal', 'SIGTERM', '--no-healthcheck', 'none', '--read-only', '65532:65532', 'ALL', 'no-new-privileges', '--cpu-period', '100000', '--cpu-quota', '50000', '/workspace/candidate', '/usr/local/bin/node', sha('a')]) assert.ok(args.includes(required));
  assert.ok(!args.includes('--tty')); assert.ok(!args.includes('--interactive')); assert.ok(!args.includes('--publish'));
  assert.deepEqual(buildDockerStartArguments(plan().challenge).slice(0, 3), ['container', 'start', '--attach']);
  const environment = dockerProcessEnvironment(configuration().endpoint, configuration().configRoot);
  assert.deepEqual(Object.keys(environment).sort(), ['DOCKER_CLI_HINTS', 'DOCKER_CONFIG', 'DOCKER_HOST', 'HOME']);
  assert.equal(environment.DOCKER_CONFIG, configuration().configRoot);
  assert.equal(environment.HOME, '/var/empty');
  assert.notEqual(environment.HOME, environment.DOCKER_CONFIG);
});

test('contracts reject remote endpoints, root users, mutable image references, and guest manifest substitution', () => {
  for (const mutate of [
    (value) => { value.endpoint = 'tcp://example.test:2375'; },
    (value) => { value.uid = 0; },
    (value) => { value.guestToolManifest.imageContentId = 'node:latest'; },
    (value) => { value.guestToolManifest.tools[0].contentDigest = sha('9'); },
  ]) {
    const value = structuredClone(configuration()); mutate(value);
    assert.throws(() => validateDockerAdapterConfiguration(value));
  }
  const changed = structuredClone(plan()); changed.image.contentId = sha('9');
  assert.throws(() => buildDockerContainerCreateArguments(changed, configuration()));
  const comma = structuredClone(plan()); comma.mounts[0].sourcePath = '/private/tmp/pcw,docker/candidate'; comma.inputs[0].sourcePath = comma.mounts[0].sourcePath;
  assert.throws(() => buildDockerContainerCreateArguments(comma, configuration()));
  const wrongGuest = structuredClone(plan()); wrongGuest.checks[0].executable.contentDigest = sha('8');
  assert.throws(() => buildDockerContainerCreateArguments(wrongGuest, configuration()));
  const interpreted = structuredClone(plan());
  interpreted.checks[0].executable = {path: '/workspace/candidate/check.mjs', contentDigest: sha('f'), invocation: {mode: 'interpreter', interpreter: {toolchainId: 'node', path: '/usr/local/bin/node', contentDigest: sha('b')}}};
  const interpretedArgs = buildDockerContainerCreateArguments(interpreted, configuration());
  assert.equal(interpretedArgs[interpretedArgs.indexOf('--entrypoint') + 1], '/usr/local/bin/node');
  assert.deepEqual(interpretedArgs.slice(-2), ['/workspace/candidate/check.mjs', 'check.mjs']);
});

test('ownership is challenge-exact and does not expose host paths', () => {
  const first = dockerOwnership('challenge:docker-pilot-0001');
  const second = dockerOwnership('challenge:docker-pilot-0002');
  assert.notEqual(first.containerName, second.containerName);
  assert.equal(JSON.stringify(first).includes('/private/'), false);
});

test('container inspection rejects entrypoint, mount, environment, policy, limit, label, and exit-shape drift', () => {
  const p = plan(); const config = configuration(); const ownership = dockerOwnership(p.challenge);
  const expected = {containerName: ownership.containerName, challenge: p.challenge, imageContentId: p.image.contentId, user: '65532:65532', memoryBytes: p.resources.memoryBytes, cpuPeriod: 100000, cpuQuota: p.resources.cpuMillis * 100, pids: p.resources.pids, hostname: 'pcw-runner', workingDirectory: '/workspace/candidate', entrypoint: '/usr/local/bin/node', arguments: ['check.mjs'], environment: ['CI=1'], mounts: [{source: '/private/tmp/pcw-docker/candidate', target: '/workspace/candidate', readOnly: true}], tmpfs: {'/tmp': 'rw,noexec,nosuid,nodev,size=536870912,mode=1777'}};
  const container = [{Id: 'container-id', Name: `/${ownership.containerName}`, Image: p.image.contentId, Config: {Labels: {'pcw.external-runtime.challenge': p.challenge, 'pcw.external-runtime.owner': 'proof-carrying-workflows'}, User: expected.user, Hostname: expected.hostname, StopSignal: 'SIGTERM', Healthcheck: {Test: ['NONE']}, WorkingDir: expected.workingDirectory, Entrypoint: [expected.entrypoint], Cmd: expected.arguments, Env: expected.environment, AttachStdin: false, OpenStdin: false, StdinOnce: false, Tty: false}, HostConfig: {NetworkMode: 'none', ReadonlyRootfs: true, Tmpfs: expected.tmpfs, Privileged: false, CapDrop: ['ALL'], CapAdd: [], SecurityOpt: ['no-new-privileges'], Devices: [], PortBindings: {}, RestartPolicy: {Name: 'no', MaximumRetryCount: 0}, Memory: expected.memoryBytes, MemorySwap: expected.memoryBytes, CpuPeriod: expected.cpuPeriod, CpuQuota: expected.cpuQuota, PidsLimit: expected.pids}, Mounts: [{Source: expected.mounts[0].source, Destination: expected.mounts[0].target, RW: false}], State: {Status: 'created', Running: false, Restarting: false, OOMKilled: false, Dead: false, Error: '', ExitCode: 0}}];
  assert.equal(validateDockerContainerInspection(container, expected).exitCode, 0);
  for (const mutate of [
    (value) => { value[0].Config.Entrypoint = ['/bin/sh']; },
    (value) => { value[0].Config.Env = ['TOKEN=secret']; },
    (value) => { value[0].Mounts[0].RW = true; },
    (value) => { value[0].HostConfig.NetworkMode = 'bridge'; },
    (value) => { value[0].HostConfig.Privileged = true; },
    (value) => { value[0].HostConfig.CapAdd = ['SYS_ADMIN']; },
    (value) => { value[0].HostConfig.SecurityOpt.push('label=disable'); },
    (value) => { value[0].HostConfig.RestartPolicy.Name = 'always'; },
    (value) => { value[0].Config.Healthcheck.Test = ['CMD', 'probe']; },
    (value) => { value[0].HostConfig.Memory += 1; },
    (value) => { value[0].HostConfig.CpuQuota += 1; },
    (value) => { value[0].Config.Hostname = 'foreign'; },
    (value) => { value[0].Config.Labels['pcw.external-runtime.challenge'] = 'other'; },
  ]) { const changed = structuredClone(container); mutate(changed); assert.throws(() => validateDockerContainerInspection(changed, expected)); }
  for (const mutate of [
    (value) => { value[0].State.OOMKilled = true; },
    (value) => { value[0].State.Dead = true; },
    (value) => { value[0].State.Restarting = true; },
    (value) => { value[0].State.Error = 'engine error'; },
  ]) { const changed = structuredClone(container); mutate(changed); const state = validateDockerContainerInspection(changed, expected); assert.ok(state.oomKilled || state.dead || state.restarting || state.error !== ''); }
  assert.deepEqual(validateDockerAdapterConfiguration(config), config);
});

test('launcher acquisition is content-addressed, concurrent-safe, read-only, and rejects tamper and symlinks', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-docker-cache.')));
  try {
    const source = join(root, 'docker'); const cache = join(root, 'cache');
    await writeFile(source, '#!/bin/false\n', {mode: 0o700});
    const [one, two] = await Promise.all([acquireDockerLauncher({sourcePath: source, cacheDirectory: cache}), acquireDockerLauncher({sourcePath: source, cacheDirectory: cache})]);
    assert.deepEqual(one, two); assert.equal(one.retained, true); assert.equal((await readFile(one.path, 'utf8')), '#!/bin/false\n');
    assert.deepEqual(await verifyCachedDockerLauncher(one), one);
    await chmod(one.path, 0o700); await writeFile(one.path, 'tampered\n');
    await assert.rejects(acquireDockerLauncher({sourcePath: source, cacheDirectory: cache}), {code: 'docker-engine.cache-integrity-mismatch'});
    const link = join(root, 'docker-link'); await symlink(source, link);
    await assert.rejects(acquireDockerLauncher({sourcePath: link, cacheDirectory: join(root, 'other')}));
    const permissive = join(root, 'permissive'); await mkdir(permissive, {mode: 0o700}); await chmod(permissive, 0o755);
    await assert.rejects(acquireDockerLauncher({sourcePath: source, cacheDirectory: permissive}), {code: 'docker-engine.cache-path-invalid'});
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('guest manifest integrity and pure import boundary are strict', async () => {
  assert.deepEqual(validateGuestToolManifest(guestManifest()), guestManifest());
  const sources = await Promise.all(['index.mjs', 'contracts.mjs', 'errors.mjs'].map((name) => readFile(new URL(`../src/${name}`, import.meta.url), 'utf8')));
  assert.equal(sources.some((source) => /node:fs|node:child_process|node:net|node:http/u.test(source)), false);
  assert.ok(stableStringify(guestManifest()).length > 0);
});

test('bounded inspection binds launcher, real daemon identity, server platform, and immutable image platform', async () => {
  const responses = new Map([
    ['version --format {{json .}}', JSON.stringify({Client: {Version: '27.0.1'}, Server: {Version: '27.0.1', ApiVersion: '1.46', Os: 'linux', Arch: 'arm64'}})],
    ['info --format {{json .}}', JSON.stringify({ID: 'real-daemon-id', Driver: 'overlay2', KernelVersion: '6.8', OperatingSystem: 'Docker Desktop', SecurityOptions: ['name=seccomp']})],
    [`image inspect ${sha('a')}`, JSON.stringify([{Id: sha('a'), Os: 'linux', Architecture: 'arm64', Config: {Env: ['PATH=/usr/local/bin']}}])],
  ]);
  const run = async (_file, args, options) => {
    assert.deepEqual(Object.keys(options.env).sort(), ['DOCKER_CLI_HINTS', 'DOCKER_CONFIG', 'DOCKER_HOST', 'HOME']);
    return {exitCode: 0, stdout: responses.get(args.join(' ')), stderr: ''};
  };
  const facts = await inspectDockerRuntime({launcherPath: '/private/tmp/docker', launcherContentDigest: sha('d'), configDirectory: configuration().configRoot, configuration: configuration(), run});
  assert.deepEqual(facts.launcher, {id: 'docker-cli', version: '27.0.1', contentDigest: sha('d')});
  assert.match(facts.engine.id, /^docker-[0-9a-f]{24}$/u);
  assert.deepEqual(facts.platform, {os: 'linux', architecture: 'arm64'});
  assert.deepEqual(facts.imageEnvironment, {PATH: '/usr/local/bin'});
  const changed = new Map(responses); changed.set(`image inspect ${sha('a')}`, JSON.stringify([{Id: sha('a'), Os: 'linux', Architecture: 'amd64', Config: {Env: []}}]));
  await assert.rejects(inspectDockerRuntime({launcherPath: '/private/tmp/docker', launcherContentDigest: sha('d'), configDirectory: configuration().configRoot, configuration: configuration(), run: async (_file, args) => ({exitCode: 0, stdout: changed.get(args.join(' ')), stderr: ''})}));
});

test('cleanup uses the validated preparation config, remains idempotent after engine removal, and never deletes corrupt config', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-docker-cleanup.')));
  try {
    const configRoot = join(root, 'config'); await mkdir(configRoot, {mode: 0o700});
    const config = configuration(root); config.configRoot = configRoot;
    const challenge = 'challenge:docker-cleanup-0001';
    const resource = {id: `${challenge}:container:1`, kind: 'container', ownershipLabel: `pcw-external-runtime:${challenge}`};
    const facts = {launcher: {id: 'docker-cli', version: '27.0.1', contentDigest: sha('d')}, engine: {id: 'docker-123456789012345678901234', version: '27.0.1', endpoint: config.endpoint, contentDigest: sha('e')}, platform: {os: 'linux', architecture: 'arm64'}, image: {contentId: sha('a')}, imageEnvironment: {}, guestTools: guestManifest()};
    let present = true; let running = true; let termIgnored = false; const calls = [];
    const run = async (_file, args, options) => {
      calls.push(args.join(' ')); assert.equal(options.env.DOCKER_CONFIG, configRoot);
      if (args[0] === 'container' && args[1] === 'ls') return {exitCode: 0, stdout: present ? 'cid\n' : '', stderr: ''};
      if (args[0] === 'container' && args[1] === 'inspect' && args[2] === '--format') return {exitCode: 0, stdout: `${running}\n`, stderr: ''};
      if (args[0] === 'container' && args[1] === 'kill') { if (args.includes('KILL') || !termIgnored) running = false; return {exitCode: 0, stdout: '', stderr: ''}; }
      if (args[0] === 'container' && args[1] === 'wait') { if (termIgnored && running) throw new Error('timeout'); return {exitCode: 0, stdout: '', stderr: ''}; }
      if (args[0] === 'container' && args[1] === 'rm') { present = false; return {exitCode: 0, stdout: '', stderr: ''}; }
      throw new Error('unexpected');
    };
    const adapter = new DockerEngineAdapter({adapterIdentity: {}, launcher: {path: join(root, 'launcher'), contentDigest: sha('d')}, preparedFacts: facts, configuration: config, plan: {}, authority: {}, run, runEvidence: async () => { throw new Error('unused'); }});
    const configResource = {id: `${challenge}:temp-config:0`, kind: 'temp-config', ownershipLabel: resource.ownershipLabel};
    await adapter.create(configResource);
    await writeFile(join(adapter.configDirectory(challenge), 'config.json'), '{"credsStore":"host"}\n');
    assert.equal(await adapter.stop(resource), true);
    await adapter.wait(resource); await adapter.remove(resource);
    assert.equal(await adapter.stop(resource), true); await adapter.kill(resource); await adapter.wait(resource); await adapter.remove(resource);
    await assert.rejects(adapter.remove(configResource));
    assert.ok(calls.some((call) => call.includes('kill --signal TERM')));
    assert.equal(await readFile(join(adapter.configDirectory(challenge), 'config.json'), 'utf8'), '{"credsStore":"host"}\n');

    const forcedChallenge = 'challenge:docker-cleanup-0002';
    const forcedConfig = {id: `${forcedChallenge}:temp-config:0`, kind: 'temp-config', ownershipLabel: `pcw-external-runtime:${forcedChallenge}`};
    const forcedContainer = {id: `${forcedChallenge}:container:1`, kind: 'container', ownershipLabel: forcedConfig.ownershipLabel};
    await adapter.create(forcedConfig); present = true; running = true; termIgnored = true;
    assert.equal(await adapter.stop(forcedContainer), false);
    await adapter.kill(forcedContainer); termIgnored = false;
    await adapter.wait(forcedContainer); await adapter.remove(forcedContainer); await adapter.remove(forcedConfig);
    assert.ok(calls.some((call) => call.includes('kill --signal KILL')));
    await chmod(configRoot, 0o755);
    await assert.rejects(adapter.cleanupEnvironment(), {code: 'docker-engine.config-invalid'});
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('interpreted candidate executable bytes are rehashed from the exact mounted path', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-docker-candidate.')));
  try {
    const bytes = Buffer.from("process.stdout.write('ok\\n');\n");
    await writeFile(join(root, 'check.mjs'), bytes);
    const value = plan();
    value.inputs[0].sourcePath = root; value.mounts[0].sourcePath = root;
    value.checks[0].executable = {path: '/workspace/candidate/check.mjs', contentDigest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`, invocation: {mode: 'interpreter', interpreter: {toolchainId: 'node', path: '/usr/local/bin/node', contentDigest: sha('b')}}};
    await verifyCandidateExecutable(value);
    await writeFile(join(root, 'check.mjs'), 'changed\n');
    await assert.rejects(verifyCandidateExecutable(value), {code: 'external-runtime.provenance-drift'});
    await rm(join(root, 'check.mjs')); await symlink('/etc/passwd', join(root, 'check.mjs'));
    await assert.rejects(verifyCandidateExecutable(value));
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('read-only input trees bind files, modes, directories, and link payloads', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-docker-input.')));
  try {
    await mkdir(join(root, 'src')); await writeFile(join(root, 'src', 'file.php'), '<?php\n');
    await symlink('src/file.php', join(root, 'alias.php'));
    const first = await computeReadOnlyInputTreeDigest(root);
    assert.equal(first.entries, 3); assert.equal(first.bytes, 18); assert.match(first.contentDigest, /^sha256:[0-9a-f]{64}$/u);
    assert.deepEqual(await computeReadOnlyInputTreeDigest(root), first);
    await writeFile(join(root, 'src', 'file.php'), '<?php changed\n');
    assert.notEqual((await computeReadOnlyInputTreeDigest(root)).contentDigest, first.contentDigest);
    await assert.rejects(computeReadOnlyInputTreeDigest(root, {maximumEntries: 1}), {code: 'docker-engine.input-too-large'});
  } finally { await rm(root, {recursive: true, force: true}); }
});
