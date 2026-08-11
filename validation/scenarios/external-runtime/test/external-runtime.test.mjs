import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync} from 'node:crypto';
import {lstat, mkdtemp, mkdir, readFile, readdir, realpath, rename, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

import {
  computeExternalRuntimeTrustPolicyDigest,
  createExternalRuntimeAttestation,
} from '@proof-carrying-workflows/authenticated-provenance/runtime-v2';
import {
  buildExternalRuntimeEnvelope,
  computeExternalRuntimeAuthorityDigest,
  computeExternalRuntimePlanDigest,
  createSentinel,
  deriveExternalRuntimeAuthority,
  validateExternalRuntimeAuthority,
  validateExternalRuntimeObservation,
  validateExternalRuntimePlan,
} from '@proof-carrying-workflows/external-runtime';
import {inspectExecutable} from '@proof-carrying-workflows/evidence/inspection';
import {runGitEvidence} from '@proof-carrying-workflows/evidence';
import {captureGitWorktreeTransition} from '@proof-carrying-workflows/git-adapter';
import {recoverExternalRuntimeRuns, runExternalRuntime} from '@proof-carrying-workflows/external-runtime/supervisor';
import {verifyExternalRuntimeEvidenceEnvelope} from '@proof-carrying-workflows/external-runtime/verification';
import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';

import {
  createFakeRuntimeFixture,
  FakeEngineAdapter,
  runFakeExternalRuntimeScenario,
} from '../src/index.mjs';

const execFileAsync = promisify(execFile);

async function withRoot(callback) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-external-runtime-validation.')));
  try { return await callback(root); } finally { await rm(root, {recursive: true, force: true}); }
}

function digest(value) {
  return `sha256:${createHash('sha256').update(stableStringify(canonicalize(value)), 'utf8').digest('hex')}`;
}

function resignObservationIntegrity(observation) {
  const {integrity, ...preimage} = observation;
  return canonicalize({...preimage, integrity: {...integrity, digest: digest(preimage)}});
}

function resignEnvelopeIntegrity(envelope) {
  const {integrity, ...preimage} = envelope;
  return canonicalize({...preimage, integrity: {...integrity, digest: digest(preimage)}});
}

function verificationOptions(fixture, overrides = {}) {
  return {
    authority: fixture.authority,
    expectedAuthorityDigest: fixture.expectedAuthorityDigest,
    expectedPlanDigest: fixture.expectedPlanDigest,
    runtimeTrustPolicy: fixture.runtimeTrustPolicy,
    expectedRuntimeTrustPolicyDigest: fixture.expectedRuntimeTrustPolicyDigest,
    plan: fixture.plan,
    ...overrides,
  };
}

function rebindFixture(fixture) {
  fixture.expectedPlanDigest = computeExternalRuntimePlanDigest(fixture.plan);
  fixture.authority = deriveExternalRuntimeAuthority(fixture.plan, {
    id: fixture.runtimeTrustPolicy.id,
    generation: fixture.runtimeTrustPolicy.generation,
    digest: fixture.expectedRuntimeTrustPolicyDigest,
  });
  fixture.expectedAuthorityDigest = computeExternalRuntimeAuthorityDigest(fixture.authority);
  return fixture;
}

async function readOnlyJournal(journalDirectory) {
  const [name] = await readdir(journalDirectory);
  const lines = (await readFile(join(journalDirectory, name), 'utf8')).trim().split('\n');
  return {name, lines, events: lines.map(JSON.parse)};
}

function seedResourcesAtPrefix(adapter, events) {
  for (const event of events) {
    if (event.resource === null) continue;
    if (['resource-created', 'resource-discovered'].includes(event.transition)) adapter.seed(event.resource);
    if (['resource-removed', 'resource-force-removed'].includes(event.transition)) adapter.resources.delete(event.resource.id);
  }
}

test('ordinary pass and fail produce verified v2 envelopes without conflating runner failure', async () => withRoot(async (root) => {
  const passed = await runFakeExternalRuntimeScenario(join(root, 'pass'));
  assert.equal(passed.result.status, 'completed');
  assert.equal(passed.verification.valid, true);
  assert.deepEqual(passed.verification.evidenceRecords.map(({result}) => result), ['pass']);
  const failed = await runFakeExternalRuntimeScenario(join(root, 'fail'), {mode: 'fail', challenge: 'challenge:fake-runtime-000002'});
  assert.equal(failed.result.status, 'completed');
  assert.equal(failed.verification.valid, true);
  assert.deepEqual(failed.verification.evidenceRecords.map(({result}) => result), ['fail']);
}));

test('post-cleanup adapter finalization drift blocks an envelope after zero-residue cleanup', async () => withRoot(async (root) => {
  class FinalDriftAdapter extends FakeEngineAdapter {
    async finalize() { throw new Error('engine changed after result'); }
  }
  const fixture = createFakeRuntimeFixture(root, {adapter: new FinalDriftAdapter(), challenge: 'challenge:final-runtime-drift-0001'});
  const result = await runExternalRuntime({...fixture, signal: null});
  assert.equal(result.status, 'runner-failure');
  assert.equal(result.envelope, undefined);
  assert.equal(result.cleanup.state, 'confirmed');
  assert.equal(fixture.adapter.resources.size, 0);
}));

test('v1 runner failures map to precise external-runtime failure classes without an envelope', async () => withRoot(async (root) => {
  const mappings = new Map([
    ['evidence.check-timeout', 'external-runtime.timeout'],
    ['evidence.check-output-overflow', 'external-runtime.output-overflow'],
    ['evidence.check-signaled', 'external-runtime.signal'],
    ['evidence.check-launch-failed', 'external-runtime.launch-failed'],
    ['evidence.executable-invalid', 'external-runtime.provenance-drift'],
    ['evidence.repository-changed', 'external-runtime.candidate-drift'],
    ['evidence.cleanup-failed', 'external-runtime.runtime-failed'],
  ]);
  let index = 0;
  for (const [sourceCode, expectedCode] of mappings) {
    class V1FailureAdapter extends FakeEngineAdapter {
      async execute() { throw Object.assign(new Error('redacted'), {code: sourceCode}); }
    }
    const fixture = createFakeRuntimeFixture(join(root, String(index)), {adapter: new V1FailureAdapter(), challenge: `challenge:v1-failure-map-${String(index).padStart(4, '0')}`});
    const result = await runExternalRuntime({...fixture, signal: null});
    assert.equal(result.code, expectedCode); assert.equal(result.envelope, undefined); assert.equal(result.cleanup.state, 'confirmed');
    index += 1;
  }
}));

test('summary adapter path derives all v2 results from a genuine runGitEvidence artifact and rejects mixed shapes', async () => withRoot(async (root) => {
  const repositoryPath = join(root, 'candidate');
  await mkdir(repositoryPath);
  await writeFile(join(repositoryPath, 'candidate.txt'), 'committed\n');
  await execFileAsync('git', ['init', '--quiet'], {cwd: repositoryPath});
  await execFileAsync('git', ['config', 'user.email', 'pcw@example.invalid'], {cwd: repositoryPath});
  await execFileAsync('git', ['config', 'user.name', 'PCW Validation'], {cwd: repositoryPath});
  await execFileAsync('git', ['add', 'candidate.txt'], {cwd: repositoryPath});
  await execFileAsync('git', ['commit', '--quiet', '-m', 'fixture'], {cwd: repositoryPath});
  const capture = await captureGitWorktreeTransition({repositoryPath, baselineRevision: 'HEAD'});
  const executable = await inspectExecutable(process.execPath);
  const checkPath = join(root, 'check.mjs');
  await writeFile(checkPath, "process.stdout.write('real-v1-output\\n');\n");
  const fixture = createFakeRuntimeFixture(join(root, 'run'), {challenge: 'challenge:real-v1-summary-0001'});
  fixture.plan.candidate = {
    baselineSnapshot: capture.repositoryState.baselineSnapshot,
    resultSnapshot: capture.repositoryState.resultSnapshot,
  };
  fixture.plan.inputs[0].sourcePath = repositoryPath;
  fixture.plan.mounts[0].sourcePath = repositoryPath;
  rebindFixture(fixture);

  class GenuineSummaryAdapter extends FakeEngineAdapter {
    constructor({mixed = false} = {}) { super(); this.mixed = mixed; }
    async execute({authority}) {
      const evidenceArtifact = await runGitEvidence({
        repositoryPath,
        baselineRevision: 'HEAD',
        plan: {
          version: '1', id: authority.id, authorizationId: `authorization:${authority.id}`,
          baselineSnapshot: authority.candidate.baselineSnapshot,
          checks: [{id: authority.orderedChecks[0].id, executable: {path: process.execPath, sha256: executable.sha256}, arguments: [checkPath], workingDirectory: '.', environment: {}, timeoutMilliseconds: 5_000, maxOutputBytes: 10_000}],
        },
      });
      const result = {evidenceArtifact, runtime: authority.runtime, sentinels: [createSentinel(authority.orderedChecks[0], authority.challenge, evidenceArtifact.checks[0].exitCode)]};
      if (this.mixed) result.candidate = authority.candidate;
      return result;
    }
  }

  fixture.adapter = new GenuineSummaryAdapter();
  const completed = await runExternalRuntime({...fixture, signal: null});
  assert.equal(completed.status, 'completed');
  assert.equal(completed.envelope.observation.checks[0].stdout.byteCount, 15);
  assert.deepEqual(completed.envelope.observation.checks[0].stdout, completed.envelope.evidenceArtifact.checks[0].stdout);
  assert.equal(verifyExternalRuntimeEvidenceEnvelope(completed.envelope, verificationOptions(fixture)).valid, true);

  const mixed = createFakeRuntimeFixture(join(root, 'mixed'), {challenge: 'challenge:real-v1-summary-0002'});
  mixed.plan.candidate = fixture.plan.candidate; mixed.plan.inputs[0].sourcePath = repositoryPath; mixed.plan.mounts[0].sourcePath = repositoryPath;
  rebindFixture(mixed); mixed.adapter = new GenuineSummaryAdapter({mixed: true});
  const rejected = await runExternalRuntime({...mixed, signal: null});
  assert.equal(rejected.status, 'runner-failure');
  assert.equal(rejected.envelope, undefined);
}));

test('one run-wide output limit rejects two individually bounded checks whose aggregate overflows', async () => withRoot(async (root) => {
  const overflowing = createFakeRuntimeFixture(join(root, 'overflowing'), {challenge: 'challenge:aggregate-output-0001'});
  overflowing.plan.checks.push({...structuredClone(overflowing.plan.checks[0]), id: 'quality-two'});
  overflowing.plan.resources.outputBytes = 5;
  rebindFixture(overflowing);
  const rejected = await runExternalRuntime({...overflowing, signal: null});
  assert.equal(rejected.status, 'runner-failure');
  assert.equal(rejected.code, 'external-runtime.output-overflow');
  assert.equal(rejected.envelope, undefined);

  const bounded = createFakeRuntimeFixture(join(root, 'bounded'), {challenge: 'challenge:aggregate-output-0002'});
  bounded.plan.checks.push({...structuredClone(bounded.plan.checks[0]), id: 'quality-two'});
  bounded.plan.resources.outputBytes = 6;
  rebindFixture(bounded);
  const completed = await runExternalRuntime({...bounded, signal: null});
  assert.equal(completed.status, 'completed');
  const narrowerAuthority = structuredClone(bounded.authority);
  narrowerAuthority.runtime.resources.outputBytes = 5;
  const changedObservation = structuredClone(completed.envelope.observation);
  changedObservation.runtime.resources.outputBytes = 5;
  changedObservation.authorityDigest = computeExternalRuntimeAuthorityDigest(narrowerAuthority);
  assert.throws(() => validateExternalRuntimeObservation(
    resignObservationIntegrity(changedObservation),
    narrowerAuthority,
  ));
}));

test('strict schemas reject v1 unions, unknown fields, duplicate IDs, tag images, secrets, remote engines, and unsafe runtime categories', async () => withRoot(async (root) => {
  const {plan, authority, expectedPlanDigest, expectedAuthorityDigest, expectedRuntimeTrustPolicyDigest} = createFakeRuntimeFixture(root);
  for (const mutate of [
    (value) => { value.version = '1'; },
    (value) => { value.extra = true; },
    (value) => { value.checks.push({...value.checks[0]}); },
    (value) => { value.image.contentId = 'fake:latest'; },
    (value) => { value.checks[0].environment.API_TOKEN = 'secret'; },
    (value) => { value.engine.endpoint = 'tcp://remote'; },
    (value) => { value.network.mode = 'bridge'; },
    (value) => { value.network.publishedPorts = [8080]; },
    (value) => { value.security.user = 'root'; },
    (value) => { value.security.devices = ['/dev/null']; },
    (value) => { value.security.secrets = ['secret']; },
    (value) => { value.security.hostSocket = true; },
    (value) => { value.mounts[0].readOnly = false; },
    (value) => { value.mounts[0].sourcePath = '/Users'; },
    (value) => { value.mounts[0].sourcePath = '/Users/name/project'; },
    (value) => { value.mounts[0].sourcePath = '/home/name/project'; },
    (value) => { value.mounts[0].sourcePath = '/root/project'; },
    (value) => { value.mounts[0].sourcePath = '/tmp/../Users/name'; },
    (value) => { value.mounts[0].sourcePath = '/fixture/../home/name'; },
    (value) => { value.mounts[0].sourcePath = '/fixture//candidate'; },
    (value) => { value.mounts[0].sourcePath = '/fixture/candidate/'; },
    (value) => { value.mounts[0].sourcePath = '/fixture/.ssh'; },
    (value) => { value.mounts[0].targetPath = '/var/run/docker.sock'; },
    (value) => { value.mounts[0].targetPath = '/workspace/../home/name'; },
    (value) => { value.inputs[0].sourcePath = '/home/name/project'; },
    (value) => { value.inputs[0].sourcePath = '/tmp/../root/project'; },
    (value) => { value.adapter.executablePath = '/fixture/../bin/adapter'; },
    (value) => { value.launcher.executablePath = '/fixture//launcher'; },
    (value) => { value.checks[0].executable.path = '/fake/bin/../check'; },
    (value) => { value.adapter.version = '/Users/name/private'; },
    (value) => { value.launcher.version = 'private version'; },
    (value) => { value.engine.version = '1.0.0/private'; },
    (value) => { value.cleanup.ownership = 'borrowed'; },
  ]) {
    const changed = structuredClone(plan); mutate(changed);
    assert.throws(() => validateExternalRuntimePlan(changed));
  }
  const safeTemporary = structuredClone(plan);
  safeTemporary.inputs[0].sourcePath = '/private/tmp/pcw-candidate';
  safeTemporary.mounts[0].sourcePath = '/private/tmp/pcw-candidate';
  assert.equal(validateExternalRuntimePlan(safeTemporary).inputs[0].sourcePath, '/private/tmp/pcw-candidate');
  assert.throws(() => validateExternalRuntimePlan({...plan, checks: []}));
  const wrong = structuredClone(authority); wrong.version = '1';
  assert.throws(() => validateExternalRuntimeAuthority(wrong, {expectedPlanDigest, expectedAuthorityDigest, expectedRuntimeTrustPolicyDigest}));
  const emptyAuthority = structuredClone(authority);
  emptyAuthority.orderedChecks = [];
  emptyAuthority.runtime.environment = [];
  assert.throws(() => computeExternalRuntimeAuthorityDigest(emptyAuthority));
}));

test('input and mount closure rejects orphan, ambiguous, substituted, and wrong-kind relationships', async () => withRoot(async (root) => {
  const {plan, authority} = createFakeRuntimeFixture(root);
  const mutations = [
    (value) => { value.inputs.push({id: 'orphan', kind: 'shared-dependency', sourcePath: join(root, 'orphan'), contentDigest: `sha256:${'a'.repeat(64)}`}); },
    (value) => { value.mounts[0].inputId = 'unknown'; },
    (value) => { value.mounts[0].contentDigest = `sha256:${'b'.repeat(64)}`; },
    (value) => { value.mounts[0].sourcePath = join(root, 'other'); },
    (value) => { value.inputs[0].kind = 'shared-dependency'; },
    (value) => { value.inputs.push({...value.inputs[0], id: 'candidate-two', sourcePath: join(root, 'candidate-two')}); },
    (value) => { value.mounts.push({...value.mounts[0], id: 'mount-two'}); },
  ];
  for (const mutate of mutations) {
    const changed = structuredClone(plan); mutate(changed);
    assert.throws(() => validateExternalRuntimePlan(changed));
  }
  const changedAuthority = structuredClone(authority);
  changedAuthority.runtime.inputs[0].contentDigest = `sha256:${'c'.repeat(64)}`;
  assert.throws(() => computeExternalRuntimeAuthorityDigest(changedAuthority));
  const wrongPortableKind = structuredClone(authority);
  wrongPortableKind.runtime.inputs[0].kind = 'shared-dependency';
  assert.throws(() => computeExternalRuntimeAuthorityDigest(wrongPortableKind));

  const related = structuredClone(plan);
  related.inputs.push(
    {id: 'shared-input', kind: 'shared-dependency', sourcePath: join(root, 'shared'), contentDigest: `sha256:${'d'.repeat(64)}`},
    {id: 'config-input', kind: 'configuration', sourcePath: join(root, 'config'), contentDigest: `sha256:${'e'.repeat(64)}`},
  );
  related.mounts.push(
    {id: 'shared-mount', kind: 'dependency', inputId: 'shared-input', sourcePath: join(root, 'shared'), targetPath: '/workspace/shared', readOnly: true, contentDigest: `sha256:${'d'.repeat(64)}`},
    {id: 'config-mount', kind: 'configuration', inputId: 'config-input', sourcePath: join(root, 'config'), targetPath: '/workspace/config', readOnly: true, contentDigest: `sha256:${'e'.repeat(64)}`},
  );
  assert.equal(validateExternalRuntimePlan(related).inputs.length, 3);
  const duplicateSource = structuredClone(related);
  duplicateSource.inputs[2].sourcePath = duplicateSource.inputs[1].sourcePath;
  duplicateSource.mounts[2].sourcePath = duplicateSource.mounts[1].sourcePath;
  assert.throws(() => validateExternalRuntimePlan(duplicateSource));
  const duplicateTarget = structuredClone(related);
  duplicateTarget.mounts[2].targetPath = duplicateTarget.mounts[1].targetPath;
  assert.throws(() => validateExternalRuntimePlan(duplicateTarget));

  const portable = deriveExternalRuntimeAuthority(related, authority.runtimeTrustPolicy);
  const duplicatePortableSource = structuredClone(portable);
  duplicatePortableSource.runtime.inputs[2].sourceDigest = duplicatePortableSource.runtime.inputs[1].sourceDigest;
  duplicatePortableSource.runtime.mounts[2].sourceDigest = duplicatePortableSource.runtime.mounts[1].sourceDigest;
  assert.throws(() => computeExternalRuntimeAuthorityDigest(duplicatePortableSource));
  const duplicatePortableTarget = structuredClone(portable);
  duplicatePortableTarget.runtime.mounts[2].targetDigest = duplicatePortableTarget.runtime.mounts[1].targetDigest;
  assert.throws(() => computeExternalRuntimeAuthorityDigest(duplicatePortableTarget));
}));

test('command closure binds executable content, invocation mode, interpreter, and exact toolchain references', async () => withRoot(async (root) => {
  const {plan, authority, expectedPlanDigest, expectedAuthorityDigest, expectedRuntimeTrustPolicyDigest} = createFakeRuntimeFixture(root);
  for (const mutate of [
    (value) => { value.checks[0].toolchainIds = []; },
    (value) => { value.checks[0].toolchainIds = ['unknown']; },
    (value) => { value.checks[0].toolchainIds.push('fake-tool'); },
    (value) => { value.checks[0].executable.contentDigest = 'invalid'; },
    (value) => { value.checks[0].executable.invocation.interpreter = {toolchainId: 'fake-tool', path: '/fake/bin/node', contentDigest: value.toolchain[0].contentDigest}; },
  ]) {
    const changed = structuredClone(plan); mutate(changed);
    assert.throws(() => validateExternalRuntimePlan(changed));
  }
  const interpreted = structuredClone(plan);
  interpreted.checks[0].executable.invocation = {
    mode: 'interpreter',
    interpreter: {toolchainId: 'fake-tool', path: '/fake/bin/node', contentDigest: interpreted.toolchain[0].contentDigest},
  };
  assert.equal(validateExternalRuntimePlan(interpreted).checks[0].executable.invocation.mode, 'interpreter');
  for (const mutate of [
    (value) => { value.checks[0].executable.invocation.interpreter.toolchainId = 'unknown'; },
    (value) => { value.checks[0].executable.invocation.interpreter.contentDigest = `sha256:${'d'.repeat(64)}`; },
    (value) => { value.checks[0].executable.invocation.interpreter.path = '/fake/bin/../node'; },
  ]) {
    const changed = structuredClone(interpreted); mutate(changed);
    assert.throws(() => validateExternalRuntimePlan(changed));
  }
  const executableSubstitution = structuredClone(plan);
  executableSubstitution.checks[0].executable.contentDigest = `sha256:${'e'.repeat(64)}`;
  assert.throws(() => validateExternalRuntimeAuthority(
    deriveExternalRuntimeAuthority(executableSubstitution, authority.runtimeTrustPolicy),
    {expectedPlanDigest, expectedAuthorityDigest, expectedRuntimeTrustPolicyDigest},
  ));
  const portableOrphan = structuredClone(authority);
  portableOrphan.orderedChecks[0].toolchainIds = ['unknown'];
  assert.throws(() => computeExternalRuntimeAuthorityDigest(portableOrphan));
  const portableDuplicate = structuredClone(authority);
  portableDuplicate.orderedChecks[0].toolchainIds.push('fake-tool');
  assert.throws(() => computeExternalRuntimeAuthorityDigest(portableDuplicate));
}));

test('authority, full plan, and policy substitutions are rejected against independent anchors', async () => withRoot(async (root) => {
  const run = await runFakeExternalRuntimeScenario(root);
  const {fixture, result} = run;
  const changedPlan = structuredClone(fixture.plan); changedPlan.checks[0].arguments.push('--changed');
  assert.throws(() => verifyExternalRuntimeEvidenceEnvelope(result.envelope, verificationOptions(fixture, {plan: changedPlan})));
  const changedAuthority = structuredClone(fixture.authority); changedAuthority.runtime.resources.pids += 1;
  assert.throws(() => verifyExternalRuntimeEvidenceEnvelope(result.envelope, verificationOptions(fixture, {authority: changedAuthority})));
  const changedPolicy = structuredClone(fixture.runtimeTrustPolicy); changedPolicy.generation += 1;
  assert.throws(() => verifyExternalRuntimeEvidenceEnvelope(result.envelope, verificationOptions(fixture, {runtimeTrustPolicy: changedPolicy})));
  assert.throws(() => verifyExternalRuntimeEvidenceEnvelope(result.envelope, verificationOptions(fixture, {expectedAuthorityDigest: `sha256:${'0'.repeat(64)}`})));
}));

test('wrong, revoked, and evidence-only policies cannot authorize an external runtime signature', async () => withRoot(async (root) => {
  const {fixture, result} = await runFakeExternalRuntimeScenario(root);
  const {publicKey} = generateKeyPairSync('ed25519');
  const wrong = structuredClone(fixture.runtimeTrustPolicy);
  wrong.keys[0].publicKey.value = publicKey.export({format: 'der', type: 'spki'}).toString('base64url');
  assert.throws(() => computeExternalRuntimeTrustPolicyDigest(wrong));
  const revoked = structuredClone(fixture.runtimeTrustPolicy); revoked.keys[0].status = 'revoked';
  const revokedDigest = computeExternalRuntimeTrustPolicyDigest(revoked);
  assert.throws(() => verifyExternalRuntimeEvidenceEnvelope(result.envelope, verificationOptions(fixture, {runtimeTrustPolicy: revoked, expectedRuntimeTrustPolicyDigest: revokedDigest})));
  const evidenceOnly = {
    version: '1', format: 'proof-carrying-workflows.evidence-runner-trust-policy', id: 'evidence-only', generation: 1,
    keys: [{...fixture.runtimeTrustPolicy.keys[0], roles: ['evidence-runner']}],
  };
  assert.throws(() => computeExternalRuntimeTrustPolicyDigest(evidenceOnly));
  const preflight = createFakeRuntimeFixture(join(root, 'preflight'), {challenge: 'challenge:wrong-key-0000001'});
  preflight.privateKey = generateKeyPairSync('ed25519').privateKey;
  await assert.rejects(runExternalRuntime({...preflight, signal: null}));
  assert.deepEqual(preflight.adapter.calls, []);
}));

test('runtime commitment drift is a runner failure across all committed families', async () => withRoot(async (root) => {
  const mutations = [
    (runtime) => { runtime.adapter.contentDigest = `sha256:${'a'.repeat(64)}`; },
    (runtime) => { runtime.launcher.version = '2.0.0'; },
    (runtime) => { runtime.engine.contentDigest = `sha256:${'b'.repeat(64)}`; },
    (runtime) => { runtime.image.contentId = `sha256:${'c'.repeat(64)}`; },
    (runtime) => { runtime.platform.architecture = 'arm64'; },
    (runtime) => { runtime.toolchain[0].contentDigest = `sha256:${'d'.repeat(64)}`; },
    (runtime) => { runtime.inputs[0].contentDigest = `sha256:${'e'.repeat(64)}`; },
    (runtime) => { runtime.mounts[0].contentDigest = `sha256:${'f'.repeat(64)}`; },
    (runtime) => { runtime.environment[0].entries[0].valueDigest = `sha256:${'9'.repeat(64)}`; },
    (runtime) => { runtime.network.mode = 'bridge'; },
    (runtime) => { runtime.security.noNewPrivileges = false; },
    (runtime) => { runtime.resources.memoryBytes += 1; },
    (runtime) => { runtime.cleanup.zeroResidueRequired = false; },
  ];
  for (const [index, mutate] of mutations.entries()) {
    const scenario = await runFakeExternalRuntimeScenario(join(root, `drift-${index}`), {
      challenge: `challenge:runtime-drift-${String(index).padStart(6, '0')}`,
      runtimeDrift(runtime) { const changed = structuredClone(runtime); mutate(changed); return changed; },
    });
    assert.equal(scenario.result.status, 'runner-failure');
  }
}));

test('missing sentinel, replay, cross-run command, and exit tampering fail without an envelope', async () => withRoot(async (root) => {
  for (const [index, sentinel] of ['missing', 'replay', 'command', 'exit'].entries()) {
    const scenario = await runFakeExternalRuntimeScenario(join(root, sentinel), {sentinel, challenge: `challenge:sentinel-${index}-000000`});
    assert.equal(scenario.result.status, 'runner-failure');
    assert.equal(scenario.result.envelope, undefined);
    assert.equal(scenario.adapter?.resources?.size ?? scenario.fixture.adapter.resources.size, 0);
  }
}));

test('launch, runtime, timeout, overflow, OOM, signal, and engine loss are runner failures with cleanup', async () => withRoot(async (root) => {
  for (const [index, mode] of ['launch', 'runtime', 'timeout', 'overflow', 'oom', 'signal', 'loss'].entries()) {
    const {result, fixture} = await runFakeExternalRuntimeScenario(join(root, mode), {mode, challenge: `challenge:failure-${index}-0000000`});
    assert.equal(result.status, 'runner-failure');
    assert.equal(result.cleanup.state, 'confirmed');
    assert.equal(result.envelope, undefined);
    assert.equal(fixture.adapter.resources.size, 0);
  }
}));

test('pre-aborted execution and forced-stop fallback clean without running or yielding evidence', async () => withRoot(async (root) => {
  const aborted = createFakeRuntimeFixture(join(root, 'abort'), {challenge: 'challenge:abort-signal-000001'});
  const controller = new AbortController(); controller.abort();
  const abortedResult = await runExternalRuntime({...aborted, signal: controller.signal});
  assert.equal(abortedResult.status, 'runner-failure');
  assert.equal(abortedResult.code, 'external-runtime.signal');
  assert.equal(abortedResult.cleanup.state, 'confirmed');
  assert.equal(aborted.adapter.calls.includes('execute'), false);
  const forced = await runFakeExternalRuntimeScenario(join(root, 'forced'), {forceKill: true, challenge: 'challenge:forced-kill-000001'});
  assert.equal(forced.result.status, 'completed');
  assert.equal(forced.fixture.adapter.calls.some((call) => call.startsWith('kill:')), true);
  assert.equal(forced.fixture.adapter.resources.size, 0);
}));

test('candidate drift, unjournaled resources, detached resources, and partial cleanup never yield evidence', async () => withRoot(async (root) => {
  const cases = [
    ['candidate', {candidateDrift: true}],
    ['unjournaled', {unjournaled: true}],
    ['detached', {detached: true}],
    ['partial', {partialCleanup: 'scratch'}],
  ];
  for (const [index, [name, options]] of cases.entries()) {
    const {result} = await runFakeExternalRuntimeScenario(join(root, name), {...options, challenge: `challenge:resource-${index}-000000`});
    assert.equal(result.status, 'runner-failure');
    assert.equal(result.envelope, undefined);
  }
}));

test('pre-existing ownership collision is rejected without touching the resource', async () => withRoot(async (root) => {
  const challenge = 'challenge:collision-00000001';
  const adapter = new FakeEngineAdapter();
  const label = `pcw-external-runtime:${challenge}`;
  adapter.seed({id: 'pre-existing', kind: 'container', ownershipLabel: label});
  const fixture = createFakeRuntimeFixture(root, {challenge, adapter});
  const result = await runExternalRuntime({...fixture, signal: null});
  assert.equal(result.code, 'external-runtime.ownership-collision');
  assert.equal(result.cleanup.state, 'pending');
  assert.equal(adapter.resources.has('pre-existing'), true);
  assert.deepEqual(adapter.calls, []);
  const recovery = await recoverExternalRuntimeRuns({journalDirectory: fixture.journalDirectory, adapter});
  assert.deepEqual(recovery.recovered, []);
  assert.equal(adapter.resources.has('pre-existing'), true);
  assert.deepEqual(adapter.calls, []);
}));

test('concurrent challenges remain isolated and never cross-clean resources', async () => withRoot(async (root) => {
  const adapter = new FakeEngineAdapter();
  const first = createFakeRuntimeFixture(root, {challenge: 'challenge:concurrent-000001', adapter});
  const second = createFakeRuntimeFixture(root, {challenge: 'challenge:concurrent-000002', adapter});
  second.journalDirectory = first.journalDirectory;
  const results = await Promise.all([
    runExternalRuntime({...first, signal: null}),
    runExternalRuntime({...second, signal: null}),
  ]);
  assert.deepEqual(results.map(({status}) => status), ['completed', 'completed']);
  assert.equal(adapter.resources.size, 0);
}));

test('journal prefixes recover idempotently after every durable lifecycle transition', async () => withRoot(async (root) => {
  const completed = await runFakeExternalRuntimeScenario(join(root, 'source'));
  assert.equal(completed.result.status, 'completed');
  const sourceJournalName = (await readdir(completed.fixture.journalDirectory))[0];
  const lines = (await readFile(join(completed.fixture.journalDirectory, sourceJournalName), 'utf8')).trim().split('\n');
  assert.ok(lines.length > 10);
  for (let index = 0; index < lines.length - 1; index += 1) {
    const recoveryRoot = join(root, `recovery-${index}`);
    await mkdir(recoveryRoot, {recursive: true});
    await writeFile(join(recoveryRoot, sourceJournalName), `${lines.slice(0, index + 1).join('\n')}\n`);
    const adapter = new FakeEngineAdapter();
    const events = lines.slice(0, index + 1).map(JSON.parse);
    for (const event of events) {
      if (event.transition === 'resource-created') adapter.seed(event.resource);
      if (event.transition === 'resource-removed' || event.transition === 'resource-force-removed') adapter.resources.delete(event.resource.id);
    }
    const first = await recoverExternalRuntimeRuns({journalDirectory: recoveryRoot, adapter});
    assert.equal(first.recovered.length, 1);
    assert.equal(first.recovered[0].cleanup.state, 'confirmed');
    assert.equal(adapter.resources.size, 0);
    const second = await recoverExternalRuntimeRuns({journalDirectory: recoveryRoot, adapter});
    assert.deepEqual(second.recovered, []);
  }
}));

test('forced cleanup and discovered-resource transition prefixes recover to zero idempotently', async () => withRoot(async (root) => {
  const forced = await runFakeExternalRuntimeScenario(join(root, 'forced-source'), {
    forceKill: true,
    challenge: 'challenge:recovery-forced-0001',
  });
  assert.equal(forced.result.status, 'completed');
  const forcedJournal = await readOnlyJournal(forced.fixture.journalDirectory);
  for (const transition of ['resource-kill-intent', 'resource-killed', 'resource-force-removed']) {
    const index = forcedJournal.events.findIndex((event) => event.transition === transition);
    assert.notEqual(index, -1, transition);
    const directory = join(root, `forced-${transition}`);
    await mkdir(directory, {recursive: true});
    await writeFile(join(directory, forcedJournal.name), `${forcedJournal.lines.slice(0, index + 1).join('\n')}\n`);
    const adapter = new FakeEngineAdapter({forceKill: true});
    seedResourcesAtPrefix(adapter, forcedJournal.events.slice(0, index + 1));
    const recovered = await recoverExternalRuntimeRuns({journalDirectory: directory, adapter});
    assert.equal(recovered.recovered.length, 1);
    assert.equal(recovered.recovered[0].cleanup.state, 'confirmed');
    assert.equal(adapter.resources.size, 0);
    assert.deepEqual((await recoverExternalRuntimeRuns({journalDirectory: directory, adapter})).recovered, []);
  }

  const discovered = await runFakeExternalRuntimeScenario(join(root, 'discovered-source'), {
    unjournaled: true,
    challenge: 'challenge:recovery-discovered-01',
  });
  assert.equal(discovered.result.status, 'runner-failure');
  assert.equal(discovered.result.envelope, undefined);
  const discoveredJournal = await readOnlyJournal(discovered.fixture.journalDirectory);
  const discoveredIndex = discoveredJournal.events.findIndex((event) => event.transition === 'resource-discovered');
  assert.notEqual(discoveredIndex, -1);
  const discoveredDirectory = join(root, 'discovered-prefix');
  await mkdir(discoveredDirectory, {recursive: true});
  await writeFile(join(discoveredDirectory, discoveredJournal.name), `${discoveredJournal.lines.slice(0, discoveredIndex + 1).join('\n')}\n`);
  const discoveredAdapter = new FakeEngineAdapter();
  seedResourcesAtPrefix(discoveredAdapter, discoveredJournal.events.slice(0, discoveredIndex + 1));
  const recoveredDiscovered = await recoverExternalRuntimeRuns({journalDirectory: discoveredDirectory, adapter: discoveredAdapter});
  assert.equal(recoveredDiscovered.recovered.length, 1);
  assert.equal(recoveredDiscovered.recovered[0].cleanup.state, 'confirmed');
  assert.equal(discoveredAdapter.resources.size, 0);
  assert.deepEqual((await recoverExternalRuntimeRuns({journalDirectory: discoveredDirectory, adapter: discoveredAdapter})).recovered, []);
}));

test('create failures before and after engine-side creation leave recoverable intent branches and no envelope', async () => withRoot(async (root) => {
  for (const [phase, createAfterSideEffect] of [['before', false], ['after', true]]) {
    const adapter = new FakeEngineAdapter(createAfterSideEffect ? {createFailure: 'container'} : {});
    if (!createAfterSideEffect) {
      adapter.create = async function create() {
        this.calls.push('create:container');
        throw new Error('fake create failure before side effect');
      };
    }
    const fixture = createFakeRuntimeFixture(join(root, phase), {
      adapter,
      challenge: `challenge:create-${phase}-failure-01`,
    });
    const result = await runExternalRuntime({...fixture, signal: null});
    assert.equal(result.status, 'runner-failure');
    assert.equal(result.envelope, undefined);
    const journal = await readOnlyJournal(fixture.journalDirectory);
    const intentIndex = journal.events.findIndex((event) => event.transition === 'resource-create-intent');
    assert.notEqual(intentIndex, -1);
    assert.equal(journal.events.slice(0, intentIndex + 1).some((event) => event.transition === 'resource-created'), false);
    const directory = join(root, `${phase}-prefix`);
    await mkdir(directory, {recursive: true});
    await writeFile(join(directory, journal.name), `${journal.lines.slice(0, intentIndex + 1).join('\n')}\n`);
    const recoveryAdapter = new FakeEngineAdapter();
    if (createAfterSideEffect) recoveryAdapter.seed(journal.events[intentIndex].resource);
    const recovery = await recoverExternalRuntimeRuns({journalDirectory: directory, adapter: recoveryAdapter});
    assert.equal(recovery.recovered.length, 1);
    assert.equal(recovery.recovered[0].cleanup.state, 'confirmed');
    assert.equal(recoveryAdapter.resources.size, 0);
    assert.deepEqual((await recoverExternalRuntimeRuns({journalDirectory: directory, adapter: recoveryAdapter})).recovered, []);
  }
}));

test('failed and pending cleanup remain non-evidence until a healthy next-start recovery confirms zero residue', async () => withRoot(async (root) => {
  for (const [state, options] of [
    ['failed', {partialCleanup: 'scratch'}],
    ['pending', {leaveCleanup: 'scratch'}],
  ]) {
    const adapter = new FakeEngineAdapter(options);
    const fixture = createFakeRuntimeFixture(join(root, state), {
      adapter,
      challenge: `challenge:cleanup-${state}-000001`,
    });
    const result = await runExternalRuntime({...fixture, signal: null});
    assert.equal(result.status, 'runner-failure');
    assert.equal(result.cleanup.state, state);
    assert.equal(result.envelope, undefined);
    assert.ok(adapter.resources.size > 0);

    const stillUnhealthy = await recoverExternalRuntimeRuns({journalDirectory: fixture.journalDirectory, adapter});
    assert.equal(stillUnhealthy.recovered.length, 1);
    assert.equal(stillUnhealthy.recovered[0].cleanup.state, state);
    assert.ok(adapter.resources.size > 0);
    const beforeHealthy = await readOnlyJournal(fixture.journalDirectory);
    assert.notEqual(beforeHealthy.events.at(-1).transition, 'recovery-completed');

    adapter.options.partialCleanup = null;
    adapter.options.leaveCleanup = null;
    const healthy = await recoverExternalRuntimeRuns({journalDirectory: fixture.journalDirectory, adapter});
    assert.equal(healthy.recovered.length, 1);
    assert.equal(healthy.recovered[0].cleanup.state, 'confirmed');
    assert.equal(adapter.resources.size, 0);
    const afterHealthy = await readOnlyJournal(fixture.journalDirectory);
    assert.equal(afterHealthy.events.at(-1).transition, 'recovery-completed');
    assert.deepEqual((await recoverExternalRuntimeRuns({journalDirectory: fixture.journalDirectory, adapter})).recovered, []);
  }
}));

test('tampered, noncanonical, and hash-broken journals reject before adapter cleanup calls', async () => withRoot(async (root) => {
  const source = await runFakeExternalRuntimeScenario(join(root, 'source'), {challenge: 'challenge:journal-tamper-00001'});
  const journal = await readOnlyJournal(source.fixture.journalDirectory);
  const prefixLength = journal.events.findIndex((event) => event.transition === 'execution-started') + 1;
  assert.ok(prefixLength > 2);
  const prefixLines = journal.lines.slice(0, prefixLength);
  const cases = new Map();
  cases.set('noncanonical', [` ${prefixLines[0]}`, ...prefixLines.slice(1)]);
  const broken = prefixLines.map((line) => line);
  const brokenEvent = JSON.parse(broken.at(-1));
  brokenEvent.transition = 'cleanup-started';
  broken[broken.length - 1] = JSON.stringify(brokenEvent);
  cases.set('hash-broken', broken);

  const changedChallenge = 'challenge:journal-tamper-00002';
  let previousDigest = null;
  const selfRehashed = journal.events.slice(0, prefixLength).map((original) => {
    const ownershipLabel = `pcw-external-runtime:${changedChallenge}`;
    const resource = original.resource === null ? null : {...original.resource, ownershipLabel};
    const preimage = canonicalize({
      version: original.version,
      format: original.format,
      sequence: original.sequence,
      challenge: changedChallenge,
      ownershipLabel,
      transition: original.transition,
      resource,
      previousDigest,
    });
    const event = canonicalize({...preimage, integrity: {...original.integrity, digest: digest(preimage)}});
    previousDigest = event.integrity.digest;
    return JSON.stringify(event);
  });
  cases.set('self-rehashed-challenge', selfRehashed);

  for (const [name, lines] of cases) {
    const directory = join(root, name);
    await mkdir(directory, {recursive: true});
    await writeFile(join(directory, journal.name), `${lines.join('\n')}\n`);
    const adapter = new FakeEngineAdapter();
    await assert.rejects(recoverExternalRuntimeRuns({journalDirectory: directory, adapter}));
    assert.deepEqual(adapter.calls, []);
  }
}));

test('symlinked or noncanonical journal paths reject without reading or writing their targets', async () => withRoot(async (root) => {
  const directoryFixture = createFakeRuntimeFixture(join(root, 'directory-link'), {challenge: 'challenge:journal-dir-link-0001'});
  const outsideDirectory = join(root, 'outside-directory');
  await mkdir(outsideDirectory, {recursive: true});
  const sentinel = join(outsideDirectory, 'sentinel');
  await writeFile(sentinel, 'unchanged');
  await mkdir(dirname(directoryFixture.journalDirectory), {recursive: true});
  await symlink(outsideDirectory, directoryFixture.journalDirectory);
  await assert.rejects(runExternalRuntime({...directoryFixture, signal: null}));
  assert.equal(await readFile(sentinel, 'utf8'), 'unchanged');
  assert.deepEqual(directoryFixture.adapter.calls, []);

  const intermediateRoot = join(root, 'intermediate-parent');
  const intermediateReferent = join(root, 'intermediate-referent');
  await mkdir(intermediateRoot, {recursive: true});
  await mkdir(intermediateReferent, {recursive: true});
  await symlink(intermediateReferent, join(intermediateRoot, 'link'));
  const intermediateFixture = createFakeRuntimeFixture(join(root, 'intermediate-fixture'), {challenge: 'challenge:journal-parent-link-01'});
  intermediateFixture.journalDirectory = join(intermediateRoot, 'link', 'must-not-create');
  await assert.rejects(runExternalRuntime({...intermediateFixture, signal: null}));
  await assert.rejects(lstat(join(intermediateReferent, 'must-not-create')), {code: 'ENOENT'});
  assert.deepEqual(intermediateFixture.adapter.calls, []);

  const recoveryDirectory = join(root, 'recovery-file-link');
  await mkdir(recoveryDirectory, {recursive: true});
  const outsideFile = join(root, 'outside-journal');
  await writeFile(outsideFile, 'do-not-read-or-change');
  await symlink(outsideFile, join(recoveryDirectory, `${'a'.repeat(64)}.ndjson`));
  const recoveryAdapter = new FakeEngineAdapter();
  await assert.rejects(recoverExternalRuntimeRuns({journalDirectory: recoveryDirectory, adapter: recoveryAdapter}));
  assert.equal(await readFile(outsideFile, 'utf8'), 'do-not-read-or-change');
  assert.deepEqual(recoveryAdapter.calls, []);

  const appendRoot = join(root, 'append-file-link');
  const appendOutside = join(root, 'append-outside');
  await writeFile(appendOutside, 'append-target-unchanged');
  const appendAdapter = new FakeEngineAdapter();
  const appendFixture = createFakeRuntimeFixture(appendRoot, {challenge: 'challenge:journal-append-0001', adapter: appendAdapter});
  appendAdapter.create = async function create(resource) {
    this.resources.set(resource.id, {...resource});
    const [name] = await readdir(appendFixture.journalDirectory);
    const journalPath = join(appendFixture.journalDirectory, name);
    await rename(journalPath, `${journalPath}.retained`);
    await symlink(appendOutside, journalPath);
    return {...resource};
  };
  const appendResult = await runExternalRuntime({...appendFixture, signal: null});
  assert.equal(appendResult.status, 'runner-failure');
  assert.equal(await readFile(appendOutside, 'utf8'), 'append-target-unchanged');

  const noncanonical = createFakeRuntimeFixture(join(root, 'noncanonical'), {challenge: 'challenge:journal-path-000001'});
  noncanonical.journalDirectory = `${root}/noncanonical/../must-not-create`;
  await assert.rejects(runExternalRuntime({...noncanonical, signal: null}));
  assert.deepEqual(noncanonical.adapter.calls, []);
}));

test('self-consistent observation/envelope tampering still fails the signed subject', async () => withRoot(async (root) => {
  const {fixture, result} = await runFakeExternalRuntimeScenario(root);
  const observation = structuredClone(result.envelope.observation);
  observation.checks[0].stdout.digest = `sha256:${'8'.repeat(64)}`;
  const changedObservation = resignObservationIntegrity(observation);
  const envelope = resignEnvelopeIntegrity({...result.envelope, observation: changedObservation});
  assert.throws(() => verifyExternalRuntimeEvidenceEnvelope(envelope, verificationOptions(fixture)));
}));

test('observation binds the cleanup-confirmed journal head separately from the recomputable resource summary', async () => withRoot(async (root) => {
  const {fixture, result} = await runFakeExternalRuntimeScenario(root);
  const journalName = (await readdir(fixture.journalDirectory))[0];
  const events = (await readFile(join(fixture.journalDirectory, journalName), 'utf8')).trim().split('\n').map(JSON.parse);
  const proof = result.envelope.observation.ownedResourceJournal;
  assert.equal(events[proof.eventCount - 1].transition, 'cleanup-confirmed');
  assert.equal(events[proof.eventCount - 1].integrity.digest, proof.headDigest);
  assert.equal(events.at(-1).transition, 'run-completed');
  assert.notEqual(events.at(-1).integrity.digest, proof.headDigest);

  const wrongSummary = structuredClone(result.envelope.observation);
  wrongSummary.ownedResourceJournal.resourceSummary.digest = `sha256:${'7'.repeat(64)}`;
  assert.throws(() => validateExternalRuntimeObservation(resignObservationIntegrity(wrongSummary), fixture.authority));

  const changedHead = structuredClone(result.envelope.observation);
  changedHead.ownedResourceJournal.headDigest = `sha256:${'6'.repeat(64)}`;
  const headEnvelope = resignEnvelopeIntegrity({...result.envelope, observation: resignObservationIntegrity(changedHead)});
  assert.throws(() => verifyExternalRuntimeEvidenceEnvelope(headEnvelope, verificationOptions(fixture)));

  const selfRehashedSummary = structuredClone(result.envelope.observation);
  selfRehashedSummary.ownedResourceJournal.resourceSummary.resources[0].resourceIdDigest = `sha256:${'5'.repeat(64)}`;
  selfRehashedSummary.ownedResourceJournal.resourceSummary.digest = digest({
    version: '2',
    challenge: selfRehashedSummary.challenge,
    eventCount: selfRehashedSummary.ownedResourceJournal.eventCount,
    resources: selfRehashedSummary.ownedResourceJournal.resourceSummary.resources,
  });
  const summaryEnvelope = resignEnvelopeIntegrity({...result.envelope, observation: resignObservationIntegrity(selfRehashedSummary)});
  assert.throws(() => verifyExternalRuntimeEvidenceEnvelope(summaryEnvelope, verificationOptions(fixture)));
}));

test('unknown portable fields, reordered checks, and duplicate environment commitments reject', async () => withRoot(async (root) => {
  const {fixture, result} = await runFakeExternalRuntimeScenario(root);
  const extraObservation = structuredClone(result.envelope.observation); extraObservation.extra = true;
  assert.throws(() => validateExternalRuntimeObservation(extraObservation, fixture.authority));
  const extraEnvelope = resignEnvelopeIntegrity({...result.envelope, extra: true});
  assert.throws(() => verifyExternalRuntimeEvidenceEnvelope(extraEnvelope, verificationOptions(fixture)));
  const reorderedPlan = structuredClone(fixture.plan);
  reorderedPlan.checks.push({...reorderedPlan.checks[0], id: 'second'});
  const reorderedAuthority = deriveExternalRuntimeAuthority(reorderedPlan, fixture.authority.runtimeTrustPolicy);
  reorderedPlan.checks.reverse();
  assert.notEqual(computeExternalRuntimePlanDigest(reorderedPlan), reorderedAuthority.fullPlanDigest);
  const duplicateEnvironment = structuredClone(fixture.authority);
  duplicateEnvironment.runtime.environment[0].entries.push({...duplicateEnvironment.runtime.environment[0].entries[0]});
  assert.throws(() => computeExternalRuntimeAuthorityDigest(duplicateEnvironment));
}));

test('offline verification survives deletion of fixture, journal, and fake engine state', async () => withRoot(async (root) => {
  const {fixture, result} = await runFakeExternalRuntimeScenario(join(root, 'live'));
  const envelope = structuredClone(result.envelope);
  const options = structuredClone(verificationOptions(fixture, {plan: null}));
  await rm(join(root, 'live'), {recursive: true, force: true});
  fixture.adapter.resources.clear();
  const verified = verifyExternalRuntimeEvidenceEnvelope(envelope, options);
  assert.equal(verified.valid, true);
}));

test('portable success/failure values contain no raw path, argv, environment value, private key, or output bytes', async () => withRoot(async (root) => {
  const {fixture, result} = await runFakeExternalRuntimeScenario(root);
  const portable = stableStringify(result);
  for (const forbidden of [root, '/fake/bin/check', 'private-argument', 'private-value', 'ok\\n', 'BEGIN PRIVATE KEY']) {
    assert.equal(portable.includes(forbidden), false, forbidden);
  }
  assert.equal(stableStringify(fixture.authority).includes(root), false);
}));

test('default, contracts, and verifier transitive import graphs have no filesystem, repository, process, or network capability', async () => {
  const packageRoot = resolve(import.meta.dirname, '../../../../packages/runtime/external-runtime/src');
  const banned = new Set(['node:fs', 'node:fs/promises', 'node:child_process', 'node:cluster', 'node:dgram', 'node:dns', 'node:http', 'node:http2', 'node:https', 'node:net', 'node:tls']);
  const importSpecifiers = (source) => [
    ...source.matchAll(/(?:import|export)\s+(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/gu),
    ...source.matchAll(/import\s*\(\s*['"]([^'"]+)['"]\s*\)/gu),
  ].map((match) => match[1]);
  for (const entry of ['index.mjs', 'contracts.mjs', 'verification.mjs']) {
    const visited = new Set();
    async function visit(path) {
      const absolute = resolve(path);
      if (visited.has(absolute)) return;
      visited.add(absolute);
      assert.doesNotMatch(absolute, /runtime\/git-adapter|orchestrator|external-runtime\/src\/supervisor/u);
      const source = await readFile(absolute, 'utf8');
      for (const specifier of importSpecifiers(source)) {
        assert.equal(banned.has(specifier), false, `${absolute} imports ${specifier}`);
        if (specifier.startsWith('.')) await visit(resolve(dirname(absolute), specifier));
        else if (specifier.startsWith('@proof-carrying-workflows/')) await visit(fileURLToPath(import.meta.resolve(specifier)));
      }
    }
    await visit(join(packageRoot, entry));
  }
  assert.match(await readFile(join(packageRoot, 'supervisor.mjs'), 'utf8'), /node:fs\/promises/u);
  assert.doesNotMatch(await readFile(join(packageRoot, 'supervisor.mjs'), 'utf8'), /node:(?:child_process|net|http|https|tls|dgram)|docker|ddev|composer|\bact\b/iu);
});
