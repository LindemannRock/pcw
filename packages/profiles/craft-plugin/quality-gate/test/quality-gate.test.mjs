/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync} from 'node:crypto';
import {execFile} from 'node:child_process';
import {mkdir, mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';

import {keyIdFromPublicKey, publicKeyRecordFromKey} from '@proof-carrying-workflows/authenticated-provenance/keys';
import {runGitEvidence} from '@proof-carrying-workflows/evidence';
import {
  buildRunnerPrivateNetworkEnvelope,
  buildRunnerPrivateNetworkObservation,
  computeRunnerPrivateNetworkAuthorityDigest,
  computeRunnerPrivateNetworkPlanDigest,
  computeRunnerPrivateNetworkTrustPolicyDigest,
  deriveRunnerPrivateNetworkAuthority,
} from '@proof-carrying-workflows/runner-private-network-profile';
import {createRunnerPrivateNetworkAttestation} from '@proof-carrying-workflows/runner-private-network-profile/signing';

import {buildCraftQualityGateClaimBundle, validateCraftQualityGateClaimBundle} from '../src/index.mjs';

const execFileAsync = promisify(execFile);
const sha = (character) => `sha256:${character.repeat(64)}`;

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-craft-quality-gate.')));
  await execFileAsync('/usr/bin/git', ['init', '--quiet', '--initial-branch=main'], {cwd: root});
  await mkdir(join(root, 'src'));
  await writeFile(join(root, 'src', 'value.php'), '<?php\n');
  await execFileAsync('/usr/bin/git', ['add', '--all'], {cwd: root});
  await execFileAsync('/usr/bin/git', ['-c', 'user.name=PCW Test', '-c', 'user.email=test@example.invalid', 'commit', '--quiet', '-m', 'fixture'], {cwd: root});
  const tree = (await execFileAsync('/usr/bin/git', ['rev-parse', 'HEAD^{tree}'], {cwd: root})).stdout.trim();
  const snapshot = `git-tree:sha1:${tree}`;
  const inputEvidence = ['base', 'candidate', 'logging', 'vendor'].map((id, index) => ({id, digest: sha(String(index + 1))}));
  const rows = [
    {id: 'candidate', kind: 'candidate', target: '/workspace/plugins/redirect-manager'},
    {id: 'vendor', kind: 'shared-dependency', target: '/workspace/vendor'},
    {id: 'base', kind: 'shared-dependency', target: '/workspace/plugins/base'},
    {id: 'logging', kind: 'shared-dependency', target: '/workspace/plugins/logging-library'},
  ].map((row) => ({...row, source: `/private/tmp/pcw-quality/${row.id}`, digest: inputEvidence.find(({id}) => id === row.id).digest}));
  const challenge = 'challenge:craft-quality-gate-0001';
  const applicationTemplate = {
    version: '2', format: 'proof-carrying-workflows.external-runtime-plan', id: 'composer-ci-full-application-template', challenge,
    adapter: {id: 'docker-engine-adapter', version: '0.1.0', executablePath: '/private/tmp/pcw-quality/adapter', contentDigest: sha('5')},
    launcher: {id: 'docker-cli', version: '1.0.0', executablePath: '/private/tmp/pcw-quality/docker', contentDigest: sha('6')},
    engine: {id: 'docker-local', version: '1.0.0', endpoint: 'local', contentDigest: sha('7')},
    platform: {os: 'linux', architecture: 'arm64'}, image: {contentId: sha('8')},
    candidate: {baselineSnapshot: snapshot, resultSnapshot: snapshot},
    checks: [{id: 'composer-ci-full', executable: {path: '/usr/local/bin/composer', contentDigest: sha('9'), invocation: {mode: 'interpreter', interpreter: {toolchainId: 'php', path: '/usr/bin/php', contentDigest: sha('a')}}}, toolchainIds: ['php', 'composer'], arguments: ['--no-cache', 'ci:full', '--no-ansi'], environment: {PATH: '/workspace/vendor/bin:/usr/bin'}, targetExit: 0}],
    toolchain: [{id: 'php', contentDigest: sha('a')}, {id: 'composer', contentDigest: sha('9')}],
    inputs: rows.map(({id, kind, source, digest}) => ({id, kind, sourcePath: source, contentDigest: digest})),
    mounts: rows.map(({id, kind, source, target, digest}) => ({id, kind: kind === 'candidate' ? 'candidate' : 'dependency', inputId: id, sourcePath: source, targetPath: target, readOnly: true, contentDigest: digest})),
    network: {mode: 'none', publishedPorts: []},
    security: {user: 'non-root', noNewPrivileges: true, capabilities: 'drop-all', devices: [], secrets: [], hostSocket: false},
    resources: {cpuMillis: 2000, memoryBytes: 1073741824, pids: 256, timeoutMilliseconds: 120000, outputBytes: 1048576},
    cleanup: {ownership: 'runner-ephemeral-only', resourceKinds: ['temp-config', 'container'], zeroResidueRequired: true},
  };
  const plan = {
    version: '1', format: 'proof-carrying-workflows.runner-private-network-plan', id: 'composer-ci-full', challenge, applicationTemplate,
    database: {id: 'database', image: {contentId: sha('b')}, platform: {os: 'linux', architecture: 'arm64'}, alias: 'db', environmentDigest: sha('c'), readiness: {tool: {id: 'mysqladmin', contentDigest: sha('d')}, argumentsDigest: sha('e'), intervalMilliseconds: 500, timeoutMilliseconds: 1000, retries: 60}, security: {privileged: false, capabilities: 'drop-all', devices: [], hostSocket: false, publishedPorts: []}, resources: {memoryBytes: 1073741824, pids: 512}},
    network: {mode: 'runner-private', internal: true, egress: 'none', publishedPorts: [], aliases: ['db']},
    cleanup: {ownership: 'runner-ephemeral-only', resources: ['application-container', 'database-container', 'network', 'temp-config'], zeroResidueRequired: true, crashRecovery: 'not-claimed'},
  };
  const {privateKey, publicKey} = generateKeyPairSync('ed25519');
  const keyId = keyIdFromPublicKey(publicKey);
  const trustPolicy = {version: '1', format: 'proof-carrying-workflows.runner-private-network-trust-policy', id: 'quality-gate-policy', generation: 1, keys: [{keyId, algorithm: 'ed25519', publicKey: publicKeyRecordFromKey(publicKey), roles: ['runner-private-network-runner'], status: 'active'}]};
  const expectedTrustPolicyDigest = computeRunnerPrivateNetworkTrustPolicyDigest(trustPolicy);
  const authority = deriveRunnerPrivateNetworkAuthority(plan, {id: trustPolicy.id, generation: trustPolicy.generation, digest: expectedTrustPolicyDigest});
  const executable = await realpath('/usr/bin/true');
  const executableDigest = `sha256:${createHash('sha256').update(await readFile(executable)).digest('hex')}`;
  const evidenceArtifact = await runGitEvidence({repositoryPath: root, baselineRevision: 'HEAD', plan: {version: '1', id: 'quality-gate-evidence', authorizationId: 'authorization:quality-gate-evidence', baselineSnapshot: snapshot, checks: [{id: 'composer-ci-full', executable: {path: executable, sha256: executableDigest}, arguments: [], workingDirectory: '.', environment: {LANG: 'C', PATH: '/usr/bin:/bin'}, timeoutMilliseconds: 5000, maxOutputBytes: 65536}]}});
  const cleanup = {state: 'confirmed', resourceDigests: plan.cleanup.resources.map((kind, index) => ({kind, digest: sha(String(index + 5))})), zeroResidueDigest: sha('f')};
  const observation = buildRunnerPrivateNetworkObservation({authority, evidenceArtifact, runtime: {applicationContainerDigest: sha('a'), databaseContainerDigest: sha('b'), networkDigest: sha('c'), databaseReadinessDigest: sha('d')}, cleanup});
  const attestation = createRunnerPrivateNetworkAttestation({authority, observation, trustPolicy, expectedTrustPolicyDigest, privateKey});
  const envelope = buildRunnerPrivateNetworkEnvelope({authority, observation, attestation});
  return {
    root,
    request: {
      runtime: {envelope, plan, authority, expectedPlanDigest: computeRunnerPrivateNetworkPlanDigest(plan), expectedAuthorityDigest: computeRunnerPrivateNetworkAuthorityDigest(authority), trustPolicy, expectedTrustPolicyDigest},
      target: {composerPackage: 'lindemannrock/craft-redirect-manager', craftHandle: 'redirect-manager', snapshot},
      sharedTargets: [
        {inputId: 'base', target: {composerPackage: 'lindemannrock/craft-plugin-base', craftHandle: 'lindemannrock-base', snapshot: 'git-tree:sha1:1111111111111111111111111111111111111111'}},
        {inputId: 'logging', target: {composerPackage: 'lindemannrock/craft-logging-library', craftHandle: 'logging-library', snapshot: 'git-tree:sha1:2222222222222222222222222222222222222222'}},
      ],
      inputEvidence,
      previousClaimDigest: null,
    },
  };
}

test('issues only a technical composer ci:full claim from retained passing runtime evidence', async () => {
  const {root, request} = await fixture();
  try {
    const bundle = buildCraftQualityGateClaimBundle(request);
    assert.equal(validateCraftQualityGateClaimBundle(bundle).claimDigest, bundle.claimDigest);
    assert.deepEqual(bundle.meaning, {auditClosure: 'not-asserted', domainCurrentness: 'not-asserted', releaseReadiness: 'not-asserted', technicalGatePassed: true});
    assert.equal(bundle.claim.dependencies.length, 3);
    assert.equal(bundle.liveInputs[0].currentness, 'as-recorded');
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('rejects retained runtime, subject, and input substitutions', async () => {
  const {root, request} = await fixture();
  try {
    for (const mutate of [
      (value) => { value.runtime.envelope.observation.runtime.networkDigest = sha('0'); },
      (value) => { value.target.snapshot = 'git-tree:sha1:3333333333333333333333333333333333333333'; },
      (value) => { value.inputEvidence[0].digest = sha('4'); },
    ]) {
      const changed = structuredClone(request); mutate(changed);
      assert.throws(() => buildCraftQualityGateClaimBundle(changed), (error) => error.code.startsWith('craft-quality-gate.'));
    }
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('rejects claim and currentness elevation in the portable bundle', async () => {
  const {root, request} = await fixture();
  try {
    const bundle = buildCraftQualityGateClaimBundle(request);
    const claimChanged = structuredClone(bundle); claimChanged.claim.basis.authorityDigest = sha('0');
    assert.throws(() => validateCraftQualityGateClaimBundle(claimChanged), {code: 'craft-quality-gate.bundle-invalid'});
    const meaningChanged = structuredClone(bundle); meaningChanged.meaning.releaseReadiness = 'asserted';
    assert.throws(() => validateCraftQualityGateClaimBundle(meaningChanged), {code: 'craft-quality-gate.bundle-invalid'});
  } finally { await rm(root, {recursive: true, force: true}); }
});
