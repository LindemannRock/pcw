/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync} from 'node:crypto';
import {execFile} from 'node:child_process';
import {mkdtemp, mkdir, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';

import {keyIdFromPublicKey, publicKeyRecordFromKey} from '@proof-carrying-workflows/authenticated-provenance/keys';
import {runGitEvidence} from '@proof-carrying-workflows/evidence';

import {
  buildRunnerPrivateNetworkEnvelope,
  buildRunnerPrivateNetworkObservation,
  canonicalRunnerPrivateNetworkTrustPolicy,
  computeRunnerPrivateNetworkAuthorityDigest,
  computeRunnerPrivateNetworkPlanDigest,
  computeRunnerPrivateNetworkTrustPolicyDigest,
  deriveRunnerPrivateNetworkAuthority,
  validatePlanAgainstRunnerPrivateNetworkAuthority,
  validateRunnerPrivateNetworkPlan,
} from '../src/index.mjs';
import {createRunnerPrivateNetworkAttestation} from '../src/signing.mjs';
import {verifyRunnerPrivateNetworkEnvelope} from '../src/verification.mjs';

const execFileAsync = promisify(execFile);

const sha = (c) => `sha256:${c.repeat(64)}`;

function fixture() {
  const {privateKey, publicKey} = generateKeyPairSync('ed25519');
  const keyId = keyIdFromPublicKey(publicKey);
  const policy = {version: '1', format: 'proof-carrying-workflows.runner-private-network-trust-policy', id: 'cluster-policy', generation: 1, keys: [{keyId, algorithm: 'ed25519', publicKey: publicKeyRecordFromKey(publicKey), roles: ['runner-private-network-runner'], status: 'active'}]};
  const policyDigest = computeRunnerPrivateNetworkTrustPolicyDigest(policy);
  const challenge = 'challenge:runner-private-network-0001';
  const template = {
    version: '2', format: 'proof-carrying-workflows.external-runtime-plan', id: 'application-template', challenge,
    adapter: {id: 'docker-cluster-adapter', version: '1.0.0', executablePath: '/private/tmp/pcw-fixture/adapter', contentDigest: sha('1')},
    launcher: {id: 'docker-cli', version: '1.0.0', executablePath: '/private/tmp/pcw-fixture/docker', contentDigest: sha('2')},
    engine: {id: 'docker-local', version: '1.0.0', endpoint: 'local', contentDigest: sha('3')},
    platform: {os: 'linux', architecture: 'arm64'}, image: {contentId: sha('4')},
    candidate: {baselineSnapshot: 'git-tree:sha1:1111111111111111111111111111111111111111', resultSnapshot: 'git-tree:sha1:1111111111111111111111111111111111111111'},
    checks: [{id: 'composer-ci-full', executable: {path: '/usr/local/bin/composer', contentDigest: sha('5'), invocation: {mode: 'interpreter', interpreter: {toolchainId: 'php', path: '/usr/bin/php', contentDigest: sha('6')}}}, toolchainIds: ['php', 'composer'], arguments: ['--no-cache', 'ci:full', '--no-ansi'], environment: {PATH: '/workspace/vendor/bin:/usr/bin'}, targetExit: 0}],
    toolchain: [{id: 'php', contentDigest: sha('6')}, {id: 'composer', contentDigest: sha('5')}],
    inputs: [{id: 'candidate', kind: 'candidate', sourcePath: '/private/tmp/pcw-fixture/candidate', contentDigest: sha('7')}],
    mounts: [{id: 'candidate', kind: 'candidate', inputId: 'candidate', sourcePath: '/private/tmp/pcw-fixture/candidate', targetPath: '/workspace/plugin', readOnly: true, contentDigest: sha('7')}],
    network: {mode: 'none', publishedPorts: []},
    security: {user: 'non-root', noNewPrivileges: true, capabilities: 'drop-all', devices: [], secrets: [], hostSocket: false},
    resources: {cpuMillis: 2000, memoryBytes: 1073741824, pids: 256, timeoutMilliseconds: 120000, outputBytes: 1048576},
    cleanup: {ownership: 'runner-ephemeral-only', resourceKinds: ['temp-config', 'container'], zeroResidueRequired: true},
  };
  const plan = {version: '1', format: 'proof-carrying-workflows.runner-private-network-plan', id: 'composer-ci-full', challenge, applicationTemplate: template,
    database: {id: 'database', image: {contentId: sha('8')}, platform: {os: 'linux', architecture: 'arm64'}, alias: 'db', environmentDigest: sha('9'), readiness: {tool: {id: 'mysqladmin', contentDigest: sha('a')}, argumentsDigest: sha('b'), intervalMilliseconds: 500, timeoutMilliseconds: 1000, retries: 60}, security: {privileged: false, capabilities: 'drop-all', devices: [], hostSocket: false, publishedPorts: []}, resources: {memoryBytes: 1073741824, pids: 512}},
    network: {mode: 'runner-private', internal: true, egress: 'none', publishedPorts: [], aliases: ['db']},
    cleanup: {ownership: 'runner-ephemeral-only', resources: ['application-container', 'database-container', 'network', 'temp-config'], zeroResidueRequired: true, crashRecovery: 'not-claimed'}};
  const authority = deriveRunnerPrivateNetworkAuthority(plan, {id: policy.id, generation: policy.generation, digest: policyDigest});
  return {plan, authority, policy, policyDigest, privateKey};
}

test('derives a distinct multi-container authority without changing the v2 template', () => {
  const {plan, authority} = fixture();
  assert.equal(validateRunnerPrivateNetworkPlan(plan).applicationTemplate.network.mode, 'none');
  assert.equal(authority.network.mode, 'runner-private');
  assert.equal(authority.database.alias, 'db');
  assert.equal(validatePlanAgainstRunnerPrivateNetworkAuthority(plan, authority).fullPlanDigest, computeRunnerPrivateNetworkPlanDigest(plan));
  assert.match(computeRunnerPrivateNetworkAuthorityDigest(authority), /^sha256:[0-9a-f]{64}$/u);
});

test('rejects published ports, external egress, extra aliases, and weakened cleanup', () => {
  for (const mutate of [
    (p) => { p.network.publishedPorts = [3306]; },
    (p) => { p.network.egress = 'allowed'; },
    (p) => { p.network.aliases.push('internet'); },
    (p) => { p.cleanup.zeroResidueRequired = false; },
    (p) => { p.cleanup.crashRecovery = 'confirmed'; },
  ]) {
    const {plan} = fixture(); mutate(plan);
    assert.throws(() => validateRunnerPrivateNetworkPlan(plan), (error) => error.code.startsWith('runner-private-network.'));
  }
});

test('rejects mutable image identities and raw database environment fields', () => {
  const {plan} = fixture();
  plan.database.image.contentId = 'mysql:8.4';
  assert.throws(() => validateRunnerPrivateNetworkPlan(plan), {code: 'runner-private-network.database-invalid'});
  const second = fixture().plan;
  second.database.environment = {MYSQL_ROOT_PASSWORD: 'root'};
  assert.throws(() => validateRunnerPrivateNetworkPlan(second), {code: 'runner-private-network.database-invalid'});
});

test('binds database, network, and plan substitutions into the authority', () => {
  const {plan, authority} = fixture();
  for (const mutate of [
    (p) => { p.database.environmentDigest = sha('c'); },
    (p) => { p.database.image.contentId = sha('d'); },
    (p) => { p.applicationTemplate.checks[0].arguments.push('--changed'); },
  ]) {
    const changed = structuredClone(plan); mutate(changed);
    assert.throws(() => validatePlanAgainstRunnerPrivateNetworkAuthority(changed, authority), {code: 'runner-private-network.plan-authority-mismatch'});
  }
});

test('trust policy is role-specific and deterministic', () => {
  const {policy, policyDigest} = fixture();
  assert.equal(computeRunnerPrivateNetworkTrustPolicyDigest(policy), policyDigest);
  const changed = structuredClone(policy); changed.keys[0].roles = ['external-runtime-runner'];
  assert.throws(() => canonicalRunnerPrivateNetworkTrustPolicy(changed), {code: 'runner-private-network.policy-invalid'});
});

test('signs and verifies the exact v1 evidence plus cleanup envelope offline', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-private-network-contract.')));
  try {
    await execFileAsync('/usr/bin/git', ['init', '--quiet', '--initial-branch=main'], {cwd: root});
    await mkdir(join(root, 'src')); await writeFile(join(root, 'src', 'value.txt'), 'fixture\n');
    await execFileAsync('/usr/bin/git', ['add', '--all'], {cwd: root});
    await execFileAsync('/usr/bin/git', ['-c', 'user.name=PCW Test', '-c', 'user.email=test@example.invalid', 'commit', '--quiet', '-m', 'fixture'], {cwd: root});
    const tree = (await execFileAsync('/usr/bin/git', ['rev-parse', 'HEAD^{tree}'], {cwd: root})).stdout.trim();
    const {plan, authority, policy, policyDigest, privateKey} = fixture();
    const snapshot = `git-tree:sha1:${tree}`;
    plan.applicationTemplate.candidate = {baselineSnapshot: snapshot, resultSnapshot: snapshot};
    const anchoredAuthority = deriveRunnerPrivateNetworkAuthority(plan, {id: policy.id, generation: policy.generation, digest: policyDigest});
    const executable = await realpath('/usr/bin/true');
    const executableDigest = `sha256:${createHash('sha256').update(await readFile(executable)).digest('hex')}`;
    const artifact = await runGitEvidence({repositoryPath: root, baselineRevision: 'HEAD', plan: {version: '1', id: 'cluster-contract-evidence', authorizationId: 'authorization:cluster-contract-evidence', baselineSnapshot: snapshot, checks: [{id: 'composer-ci-full', executable: {path: executable, sha256: executableDigest}, arguments: [], workingDirectory: '.', environment: {LANG: 'C', PATH: '/usr/bin:/bin'}, timeoutMilliseconds: 5000, maxOutputBytes: 65536}]}});
    const runtime = {applicationContainerDigest: sha('a'), databaseContainerDigest: sha('b'), networkDigest: sha('c'), databaseReadinessDigest: sha('d')};
    const cleanup = {state: 'confirmed', resourceDigests: plan.cleanup.resources.map((kind, index) => ({kind, digest: sha(String(index + 1))})), zeroResidueDigest: sha('e')};
    const observation = buildRunnerPrivateNetworkObservation({authority: anchoredAuthority, evidenceArtifact: artifact, runtime, cleanup});
    const attestation = createRunnerPrivateNetworkAttestation({authority: anchoredAuthority, observation, trustPolicy: policy, expectedTrustPolicyDigest: policyDigest, privateKey});
    const envelope = buildRunnerPrivateNetworkEnvelope({authority: anchoredAuthority, observation, attestation});
    const verified = verifyRunnerPrivateNetworkEnvelope(envelope, {plan, authority: anchoredAuthority, expectedPlanDigest: computeRunnerPrivateNetworkPlanDigest(plan), expectedAuthorityDigest: computeRunnerPrivateNetworkAuthorityDigest(anchoredAuthority), trustPolicy: policy, expectedTrustPolicyDigest: policyDigest});
    assert.deepEqual({valid: verified.valid, classification: verified.classification, cleanup: verified.cleanupConfirmed}, {valid: true, classification: 'pass', cleanup: true});
    const substituted = structuredClone(envelope); substituted.observation.runtime.networkDigest = sha('f');
    assert.throws(() => verifyRunnerPrivateNetworkEnvelope(substituted, {plan, authority: anchoredAuthority, expectedPlanDigest: computeRunnerPrivateNetworkPlanDigest(plan), expectedAuthorityDigest: computeRunnerPrivateNetworkAuthorityDigest(anchoredAuthority), trustPolicy: policy, expectedTrustPolicyDigest: policyDigest}));
    assert.notEqual(authority.fullPlanDigest, anchoredAuthority.fullPlanDigest);
  } finally { await rm(root, {recursive: true, force: true}); }
});
