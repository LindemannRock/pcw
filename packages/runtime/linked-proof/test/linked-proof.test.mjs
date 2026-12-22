/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFile as execFileCallback} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readdir, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {after, before, test} from 'node:test';

import {composeGitEvaluation} from '@proof-carrying-workflows/composition';
import {
  evidenceRecordsFromArtifact,
  runGitEvidence,
} from '@proof-carrying-workflows/evidence';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {
  computeLinkedAuthorityDigest,
  createLinkedProofBundle,
  LinkedProofError,
  verifyLinkedProofBundle,
} from '../src/index.mjs';
import {bundleDigest} from '../src/digests.mjs';
import {createFixture, nodeCheck} from './support.mjs';

const execFile = promisify(execFileCallback);
const buildCli = new URL('../src/build-cli.mjs', import.meta.url).pathname;
const verifyCli = new URL('../src/verify-cli.mjs', import.meta.url).pathname;

let fixture;
let artifacts;

function authorization(baselineSnapshot, overrides = {}) {
  return {
    version: '1',
    id: 'authorization:test',
    baselineSnapshot,
    allowedPathSelectors: [{kind: 'glob', value: '**'}],
    deniedPathSelectors: [],
    allowedActions: ['add', 'delete', 'modify'],
    requiredEvidence: ['tests'],
    ...overrides,
  };
}

function claims() {
  return {version: '1', claims: []};
}

async function evaluationFor(authorizationRecord, records) {
  return composeGitEvaluation({
    version: '1',
    capture: {
      mode: 'working-tree',
      repositoryPath: fixture.repositoryPath,
      baselineRevision: 'HEAD',
    },
    authorization: authorizationRecord,
    evidence: {version: '1', records},
    claims: claims(),
  });
}

function linkedAuthorityDigest(authorizationRecord, evidencePlan) {
  return computeLinkedAuthorityDigest({
    version: '1',
    authorization: authorizationRecord,
    evidencePlan,
  });
}

function build(authorizationRecord, evidencePlan, evidenceArtifact, evaluationArtifact) {
  return createLinkedProofBundle({
    version: '1',
    authorization: authorizationRecord,
    evidencePlan,
    expectedAuthorityDigest: linkedAuthorityDigest(authorizationRecord, evidencePlan),
    evidenceArtifact,
    evaluationArtifact,
  });
}

function planSummary(plan) {
  return {id: plan.id, fullPlanDigest: digestValue(plan)};
}

function clone(value) {
  return structuredClone(value);
}

function digestValue(value) {
  return `sha256:${createHash('sha256').update(stableStringify(value), 'utf8').digest('hex')}`;
}

function resignEvidence(artifact) {
  const {version, format, plan, candidate, evidenceRecords, checks} = artifact;
  artifact.integrity.digest = digestValue({version, format, plan, candidate, evidenceRecords, checks});
  return artifact;
}

function resignEvaluation(artifact) {
  const {version, format, capture, evaluationInput, evaluation} = artifact;
  artifact.integrity.digest = digestValue({version, format, capture, evaluationInput, evaluation});
  return artifact;
}

function resignBundle(bundle) {
  bundle.integrity.digest = bundleDigest(bundle);
  return bundle;
}

function expectCode(callback, code) {
  assert.throws(callback, (error) => {
    assert.equal(error instanceof LinkedProofError, true);
    assert.equal(error.code, code);
    assert.equal(error.message.includes('/'), false);
    return true;
  });
}

async function runNode(script, args) {
  try {
    const result = await execFile(process.execPath, [script, ...args], {encoding: 'utf8'});
    return {code: 0, stderr: result.stderr, stdout: result.stdout};
  } catch (error) {
    return {code: error.code, stderr: error.stderr, stdout: error.stdout};
  }
}

async function writeJson(name, value) {
  const path = join(fixture.temporaryRoot, name);
  await writeFile(path, stableStringify(value));
  return path;
}

before(async () => {
  fixture = await createFixture();
  await writeFile(join(fixture.repositoryPath, 'src/value.txt'), 'candidate one\n');
  const testsCheck = await nodeCheck({id: 'tests'});
  const plan = {
    version: '1',
    id: 'plan:test',
    authorizationId: 'authorization:test',
    baselineSnapshot: fixture.baselineSnapshot,
    checks: [testsCheck],
  };
  const anchoredPlan = planSummary(plan);
  const evidence = await runGitEvidence({
    repositoryPath: fixture.repositoryPath,
    baselineRevision: 'HEAD',
    plan,
  });
  const auth = authorization(fixture.baselineSnapshot);
  const records = evidenceRecordsFromArtifact(evidence);
  const acceptedEvaluation = await evaluationFor(auth, records);
  const rejectedAuthorization = authorization(fixture.baselineSnapshot, {
    allowedPathSelectors: [{kind: 'glob', value: 'docs/**'}],
  });
  const rejectedEvaluation = await evaluationFor(rejectedAuthorization, records);

  const lintCheck = await nodeCheck({id: 'lint'});
  const twoPlan = {
    version: '1',
    id: 'plan:two-checks',
    authorizationId: 'authorization:test',
    baselineSnapshot: fixture.baselineSnapshot,
    checks: [lintCheck, testsCheck],
  };
  const anchoredTwoPlan = planSummary(twoPlan);
  const twoEvidence = await runGitEvidence({
    repositoryPath: fixture.repositoryPath,
    baselineRevision: 'HEAD',
    plan: twoPlan,
  });
  const twoAuthorization = authorization(fixture.baselineSnapshot, {
    requiredEvidence: ['lint', 'tests'],
  });
  const twoEvaluation = await evaluationFor(
    twoAuthorization,
    evidenceRecordsFromArtifact(twoEvidence),
  );

  const staleRecords = records.map((record) => ({
    ...record,
    resultSnapshot: fixture.baselineSnapshot,
  }));
  const staleEvaluation = await evaluationFor(auth, staleRecords);

  const baselineMismatchAuthorization = authorization('external:other-baseline');
  const baselineMismatchEvaluation = await evaluationFor(
    baselineMismatchAuthorization,
    records,
  );

  const substitutedCheck = await nodeCheck({
    id: 'tests',
    arguments: ['-e', 'process.stdout.write("substituted plan")'],
  });
  const substitutedPlan = {
    ...plan,
    checks: [substitutedCheck],
  };
  const anchoredSubstitutedPlan = planSummary(substitutedPlan);
  const substitutedPlanEvidence = await runGitEvidence({
    repositoryPath: fixture.repositoryPath,
    baselineRevision: 'HEAD',
    plan: substitutedPlan,
  });
  const substitutedPlanEvaluation = await evaluationFor(
    auth,
    evidenceRecordsFromArtifact(substitutedPlanEvidence),
  );

  await writeFile(join(fixture.repositoryPath, 'src/value.txt'), 'candidate two\n');
  const laterPlan = {
    ...plan,
    id: 'plan:later',
  };
  const anchoredLaterPlan = planSummary(laterPlan);
  const laterEvidence = await runGitEvidence({
    repositoryPath: fixture.repositoryPath,
    baselineRevision: 'HEAD',
    plan: laterPlan,
  });
  const laterEvaluation = await evaluationFor(
    auth,
    evidenceRecordsFromArtifact(laterEvidence),
  );

  artifacts = {
    acceptedEvaluation,
    anchoredLaterPlan,
    anchoredPlan,
    anchoredSubstitutedPlan,
    anchoredTwoPlan,
    auth,
    baselineMismatchAuthorization,
    baselineMismatchEvaluation,
    evidence,
    laterEvidence,
    laterEvaluation,
    rejectedAuthorization,
    rejectedEvaluation,
    staleEvaluation,
    substitutedPlanEvaluation,
    substitutedPlanEvidence,
    twoAuthorization,
    twoEvaluation,
    twoEvidence,
  };
});

after(async () => {
  await fixture.cleanup();
});

test('builds and verifies an accepted linked-proof bundle', () => {
  const bundle = build(
    artifacts.auth,
    artifacts.anchoredPlan,
    artifacts.evidence,
    artifacts.acceptedEvaluation,
  );
  const result = verifyLinkedProofBundle(bundle, {
    expectedAuthorityDigest: linkedAuthorityDigest(artifacts.auth, artifacts.anchoredPlan),
  });
  assert.equal(result.valid, true);
  assert.equal(result.decision, 'accept');
  assert.equal(result.bundleDigest, bundle.integrity.digest);
});

test('keeps a rejected evaluation as a valid linked bundle', () => {
  const bundle = build(
    artifacts.rejectedAuthorization,
    artifacts.anchoredPlan,
    artifacts.evidence,
    artifacts.rejectedEvaluation,
  );
  assert.equal(verifyLinkedProofBundle(bundle, {
    expectedAuthorityDigest: linkedAuthorityDigest(
      artifacts.rejectedAuthorization,
      artifacts.anchoredPlan,
    ),
  }).decision, 'reject');
});

test('is byte-identical for semantically equivalent input ordering', () => {
  const reordered = {
    ...artifacts.auth,
    allowedActions: ['modify', 'delete', 'add'],
  };
  const first = build(
    artifacts.auth,
    artifacts.anchoredPlan,
    artifacts.evidence,
    artifacts.acceptedEvaluation,
  );
  const second = build(
    reordered,
    artifacts.anchoredPlan,
    artifacts.evidence,
    artifacts.acceptedEvaluation,
  );
  assert.equal(stableStringify(first), stableStringify(second));
});

test('composite authority helper is deterministic and canonicalizes semantic sets', () => {
  const reordered = {
    ...artifacts.auth,
    allowedActions: ['modify', 'delete', 'add'],
    requiredEvidence: [...artifacts.auth.requiredEvidence].reverse(),
  };
  const reorderedPlan = {
    fullPlanDigest: artifacts.anchoredPlan.fullPlanDigest,
    id: artifacts.anchoredPlan.id,
  };
  assert.equal(
    linkedAuthorityDigest(artifacts.auth, artifacts.anchoredPlan),
    linkedAuthorityDigest(reordered, reorderedPlan),
  );
});

test('composite authority helper rejects malformed, missing, and unknown plan fields', () => {
  for (const evidencePlan of [
    {id: artifacts.anchoredPlan.id, fullPlanDigest: 'sha256:not-a-digest'},
    {id: artifacts.anchoredPlan.id},
    {...artifacts.anchoredPlan, unknown: true},
  ]) {
    expectCode(() => computeLinkedAuthorityDigest({
      version: '1',
      authorization: artifacts.auth,
      evidencePlan,
    }), 'linked-proof.input-invalid');
  }
  expectCode(() => computeLinkedAuthorityDigest({
    version: '1',
    authorization: artifacts.auth,
    evidencePlan: artifacts.anchoredPlan,
    unknown: true,
  }), 'linked-proof.input-invalid');
});

test('requires the external authority anchor in builder and verifier', () => {
  expectCode(() => createLinkedProofBundle({
    version: '1',
    authorization: artifacts.auth,
    evidencePlan: artifacts.anchoredPlan,
    evidenceArtifact: artifacts.evidence,
    evaluationArtifact: artifacts.acceptedEvaluation,
  }), 'linked-proof.input-invalid');
  const bundle = build(
    artifacts.auth,
    artifacts.anchoredPlan,
    artifacts.evidence,
    artifacts.acceptedEvaluation,
  );
  expectCode(() => verifyLinkedProofBundle(bundle, {}), 'linked-proof.input-invalid');
  expectCode(() => verifyLinkedProofBundle(bundle), 'linked-proof.input-invalid');
});

test('rejects a self-consistent authority substitution against the original external anchor', () => {
  const substituted = build(
    artifacts.rejectedAuthorization,
    artifacts.anchoredPlan,
    artifacts.evidence,
    artifacts.rejectedEvaluation,
  );
  expectCode(() => verifyLinkedProofBundle(substituted, {
    expectedAuthorityDigest: linkedAuthorityDigest(artifacts.auth, artifacts.anchoredPlan),
  }), 'linked-proof.authority-anchor-mismatch');
});

test('rejects a real easier-plan substitution against the original composite anchor', () => {
  assert.equal(
    artifacts.evidence.plan.authorizationId,
    artifacts.substitutedPlanEvidence.plan.authorizationId,
  );
  assert.deepEqual(
    artifacts.evidence.plan.checkIds,
    artifacts.substitutedPlanEvidence.plan.checkIds,
  );
  assert.notEqual(
    artifacts.anchoredPlan.fullPlanDigest,
    artifacts.anchoredSubstitutedPlan.fullPlanDigest,
  );
  expectCode(() => createLinkedProofBundle({
    version: '1',
    authorization: artifacts.auth,
    evidencePlan: artifacts.anchoredSubstitutedPlan,
    expectedAuthorityDigest: linkedAuthorityDigest(artifacts.auth, artifacts.anchoredPlan),
    evidenceArtifact: artifacts.substitutedPlanEvidence,
    evaluationArtifact: artifacts.substitutedPlanEvaluation,
  }), 'linked-proof.authority-anchor-mismatch');
  const substituted = build(
    artifacts.auth,
    artifacts.anchoredSubstitutedPlan,
    artifacts.substitutedPlanEvidence,
    artifacts.substitutedPlanEvaluation,
  );
  expectCode(() => verifyLinkedProofBundle(substituted, {
    expectedAuthorityDigest: linkedAuthorityDigest(artifacts.auth, artifacts.anchoredPlan),
  }), 'linked-proof.authority-anchor-mismatch');
});

test('documents that unkeyed structural validity does not authenticate which plan executed', () => {
  const relabeledEvidence = clone(artifacts.substitutedPlanEvidence);
  relabeledEvidence.plan.fullPlanDigest = artifacts.anchoredPlan.fullPlanDigest;
  resignEvidence(relabeledEvidence);

  const structurallyValid = build(
    artifacts.auth,
    artifacts.anchoredPlan,
    relabeledEvidence,
    artifacts.substitutedPlanEvaluation,
  );
  const result = verifyLinkedProofBundle(structurallyValid, {
    expectedAuthorityDigest: linkedAuthorityDigest(artifacts.auth, artifacts.anchoredPlan),
  });
  assert.equal(result.valid, true);
  assert.equal(result.decision, 'accept');
  assert.notEqual(
    relabeledEvidence.checks[0].checkDigest,
    artifacts.evidence.checks[0].checkDigest,
  );
});

test('rejects an evidence plan ID substitution', () => {
  const evidence = clone(artifacts.evidence);
  evidence.plan.id = 'plan:substituted';
  resignEvidence(evidence);
  expectCode(() => build(
    artifacts.auth,
    artifacts.anchoredPlan,
    evidence,
    artifacts.acceptedEvaluation,
  ), 'linked-proof.linkage-mismatch');
});

test('rejects an evidence authorization ID mismatch', () => {
  const evidence = clone(artifacts.evidence);
  evidence.plan.authorizationId = 'authorization:substituted';
  resignEvidence(evidence);
  expectCode(() => build(
    artifacts.auth,
    artifacts.anchoredPlan,
    evidence,
    artifacts.acceptedEvaluation,
  ),
    'linked-proof.linkage-mismatch');
});

test('rejects an authority baseline mismatch', () => {
  expectCode(() => build(
    artifacts.baselineMismatchAuthorization,
    artifacts.anchoredPlan,
    artifacts.evidence,
    artifacts.baselineMismatchEvaluation,
  ), 'linked-proof.linkage-mismatch');
});

test('rejects evidence and evaluation baseline disagreement', () => {
  const evidence = clone(artifacts.evidence);
  evidence.plan.baselineSnapshot = 'external:different-baseline';
  evidence.candidate.repositoryState.baselineSnapshot = 'external:different-baseline';
  resignEvidence(evidence);
  expectCode(() => build(
    artifacts.auth,
    artifacts.anchoredPlan,
    evidence,
    artifacts.acceptedEvaluation,
  ),
    'linked-proof.linkage-mismatch');
});

test('rejects evidence and evaluation result disagreement', () => {
  expectCode(() => build(
    artifacts.auth,
    artifacts.anchoredPlan,
    artifacts.evidence,
    artifacts.laterEvaluation,
  ),
    'linked-proof.linkage-mismatch');
  expectCode(() => build(
    artifacts.auth,
    artifacts.anchoredLaterPlan,
    artifacts.laterEvidence,
    artifacts.acceptedEvaluation,
  ),
    'linked-proof.linkage-mismatch');
});

test('rejects missing or extra evidence records', () => {
  expectCode(() => build(
    artifacts.twoAuthorization,
    artifacts.anchoredPlan,
    artifacts.evidence,
    artifacts.twoEvaluation,
  ),
    'linked-proof.linkage-mismatch');
  expectCode(() => build(
    artifacts.auth,
    artifacts.anchoredTwoPlan,
    artifacts.twoEvidence,
    artifacts.acceptedEvaluation,
  ),
    'linked-proof.linkage-mismatch');
});

test('rejects an evaluation evidence record bound to another result', () => {
  expectCode(() => build(
    artifacts.auth,
    artifacts.anchoredPlan,
    artifacts.evidence,
    artifacts.staleEvaluation,
  ),
    'linked-proof.linkage-mismatch');
});

test('rejects internally tampered evidence and evaluation artifacts', () => {
  const evidence = clone(artifacts.evidence);
  evidence.checks[0].exitCode = 7;
  expectCode(() => build(
    artifacts.auth,
    artifacts.anchoredPlan,
    evidence,
    artifacts.acceptedEvaluation,
  ),
    'linked-proof.artifact-invalid');

  const evaluation = clone(artifacts.acceptedEvaluation);
  evaluation.evaluation.decision = 'reject';
  expectCode(() => build(
    artifacts.auth,
    artifacts.anchoredPlan,
    artifacts.evidence,
    evaluation,
  ),
    'linked-proof.artifact-invalid');
});

test('rejects tampered linkage summaries even when bundle integrity is recomputed', () => {
  const bundle = build(
    artifacts.auth,
    artifacts.anchoredPlan,
    artifacts.evidence,
    artifacts.acceptedEvaluation,
  );
  bundle.linkage.evidencePlan.id = 'plan:substituted';
  resignBundle(bundle);
  expectCode(() => verifyLinkedProofBundle(bundle, {
    expectedAuthorityDigest: linkedAuthorityDigest(artifacts.auth, artifacts.anchoredPlan),
  }), 'linked-proof.linkage-mismatch');
});

test('rejects bundle integrity tampering', () => {
  const bundle = build(
    artifacts.auth,
    artifacts.anchoredPlan,
    artifacts.evidence,
    artifacts.acceptedEvaluation,
  );
  bundle.integrity.digest = `sha256:${'0'.repeat(64)}`;
  expectCode(() => verifyLinkedProofBundle(bundle, {
    expectedAuthorityDigest: linkedAuthorityDigest(artifacts.auth, artifacts.anchoredPlan),
  }), 'linked-proof.integrity-mismatch');
});

test('rejects unknown fields at every new record layer and in API records', () => {
  const base = build(
    artifacts.auth,
    artifacts.anchoredPlan,
    artifacts.evidence,
    artifacts.acceptedEvaluation,
  );
  for (const mutate of [
    (value) => { value.unknown = true; },
    (value) => { value.authority.unknown = true; },
    (value) => { value.authority.evidencePlan.unknown = true; },
    (value) => { value.authority.evidencePlan.fullPlanDigest = 'sha256:invalid'; },
    (value) => { value.linkage.unknown = true; },
    (value) => { value.linkage.evidencePlan.unknown = true; },
    (value) => { value.linkage.repositoryState.unknown = true; },
    (value) => { value.integrity.unknown = true; },
  ]) {
    const bundle = clone(base);
    mutate(bundle);
    expectCode(() => verifyLinkedProofBundle(bundle, {
      expectedAuthorityDigest: linkedAuthorityDigest(artifacts.auth, artifacts.anchoredPlan),
    }), 'linked-proof.bundle-invalid');
  }
  expectCode(() => createLinkedProofBundle({
    version: '1',
    authorization: artifacts.auth,
    evidencePlan: artifacts.anchoredPlan,
    expectedAuthorityDigest: linkedAuthorityDigest(artifacts.auth, artifacts.anchoredPlan),
    evidenceArtifact: artifacts.evidence,
    evaluationArtifact: artifacts.acceptedEvaluation,
    unknown: true,
  }), 'linked-proof.input-invalid');
  expectCode(() => verifyLinkedProofBundle(base, {
    expectedAuthorityDigest: linkedAuthorityDigest(artifacts.auth, artifacts.anchoredPlan),
    unknown: true,
  }), 'linked-proof.input-invalid');
});

test('rejects missing fields at every new record layer', () => {
  const base = build(
    artifacts.auth,
    artifacts.anchoredPlan,
    artifacts.evidence,
    artifacts.acceptedEvaluation,
  );
  for (const mutate of [
    (value) => { delete value.format; },
    (value) => { delete value.authority.digest; },
    (value) => { delete value.authority.evidencePlan.fullPlanDigest; },
    (value) => { delete value.linkage.evidenceArtifactDigest; },
    (value) => { delete value.linkage.evidencePlan.id; },
    (value) => { delete value.linkage.repositoryState.resultSnapshot; },
    (value) => { delete value.integrity.preimageFormat; },
  ]) {
    const bundle = clone(base);
    mutate(bundle);
    expectCode(() => verifyLinkedProofBundle(bundle, {
      expectedAuthorityDigest: linkedAuthorityDigest(artifacts.auth, artifacts.anchoredPlan),
    }), 'linked-proof.bundle-invalid');
  }
});

test('offline library import graph contains no acquisition or execution capability', async () => {
  const {readFile} = await import('node:fs/promises');
  const pending = [new URL('../src/index.mjs', import.meta.url).pathname];
  const visited = new Set();
  const prohibitedModules = new Set([
    'node:fs',
    'node:fs/promises',
    'node:child_process',
    'node:http',
    'node:https',
    'node:net',
    'node:dgram',
    'node:dns',
    'node:worker_threads',
  ]);
  while (pending.length > 0) {
    const file = pending.pop();
    if (visited.has(file)) continue;
    visited.add(file);
    const source = await readFile(file, 'utf8');
    for (const match of source.matchAll(/(?:from\s+|import\s*\()(['"])([^'"]+)\1/gu)) {
      const specifier = match[2];
      assert.equal(prohibitedModules.has(specifier), false, `${file}: ${specifier}`);
      assert.equal(specifier.includes('/adapters/'), false, `${file}: ${specifier}`);
      if (specifier.startsWith('.')) {
        pending.push(resolve(dirname(file), specifier));
      } else if (specifier.startsWith('@proof-carrying-workflows/')) {
        pending.push(fileURLToPath(import.meta.resolve(specifier)));
      }
    }
  }
  assert.equal(visited.size > 10, true);
});

test('bundle adds no local path, command, environment, output, or diagnostic data', () => {
  const bundle = build(
    artifacts.auth,
    artifacts.anchoredPlan,
    artifacts.evidence,
    artifacts.acceptedEvaluation,
  );
  const serialized = stableStringify(bundle);
  assert.equal(serialized.includes(fixture.repositoryPath), false);
  for (const prohibited of [
    'repositoryPath',
    'workingDirectory',
    'executable',
    'arguments',
    'environment',
    'diagnostic',
  ]) assert.equal(serialized.includes(`"${prohibited}"`), false, prohibited);
});

test('build and verify CLIs implement success, reject, invocation, redaction, and no-write behavior', async () => {
  const authPath = await writeJson('authority.json', artifacts.auth);
  const planPath = await writeJson('evidence-plan.json', artifacts.anchoredPlan);
  const evidencePath = await writeJson('evidence.json', artifacts.evidence);
  const evaluationPath = await writeJson('evaluation.json', artifacts.acceptedEvaluation);
  const rejectAuthPath = await writeJson('reject-authority.json', artifacts.rejectedAuthorization);
  const rejectEvaluationPath = await writeJson('reject-evaluation.json', artifacts.rejectedEvaluation);
  const initialNames = (await readdir(fixture.temporaryRoot)).sort();
  const expected = linkedAuthorityDigest(artifacts.auth, artifacts.anchoredPlan);
  const success = await runNode(buildCli, [
    '--authorization', authPath,
    '--evidence-plan', planPath,
    '--expected-authority-digest', expected,
    '--evidence', evidencePath,
    '--evaluation', evaluationPath,
  ]);
  assert.equal(success.code, 0);
  assert.equal(success.stderr, '');
  const bundle = JSON.parse(success.stdout);
  const bundlePath = await writeJson('bundle.json', bundle);
  const verified = await runNode(verifyCli, [
    '--bundle', bundlePath,
    '--expected-authority-digest', expected,
  ]);
  assert.equal(verified.code, 0);
  assert.equal(verified.stderr, '');
  assert.equal(JSON.parse(verified.stdout).decision, 'accept');

  const rejected = await runNode(buildCli, [
    '--authorization', rejectAuthPath,
    '--evidence-plan', planPath,
    '--expected-authority-digest', linkedAuthorityDigest(
      artifacts.rejectedAuthorization,
      artifacts.anchoredPlan,
    ),
    '--evidence', evidencePath,
    '--evaluation', rejectEvaluationPath,
  ]);
  assert.equal(rejected.code, 1);
  assert.equal(rejected.stderr, '');
  const rejectedBundle = JSON.parse(rejected.stdout);
  assert.equal(rejectedBundle.linkage.evaluationDecision, 'reject');
  const rejectedBundlePath = await writeJson('reject-bundle.json', rejectedBundle);
  const verifiedReject = await runNode(verifyCli, [
    '--bundle', rejectedBundlePath,
    '--expected-authority-digest', linkedAuthorityDigest(
      artifacts.rejectedAuthorization,
      artifacts.anchoredPlan,
    ),
  ]);
  assert.equal(verifiedReject.code, 0);
  assert.equal(verifiedReject.stderr, '');
  assert.equal(JSON.parse(verifiedReject.stdout).decision, 'reject');

  const missingPath = join(fixture.temporaryRoot, 'private-missing-input.json');
  const failure = await runNode(buildCli, [
    '--authorization', missingPath,
    '--evidence-plan', planPath,
    '--expected-authority-digest', expected,
    '--evidence', evidencePath,
    '--evaluation', evaluationPath,
  ]);
  assert.equal(failure.code, 2);
  assert.equal(failure.stderr, '');
  assert.deepEqual(JSON.parse(failure.stdout), {
    error: {
      code: 'linked-proof.read-failed',
      message: 'An input file could not be read.',
    },
    version: '1',
  });
  assert.equal(failure.stdout.includes(missingPath), false);

  const duplicate = await runNode(verifyCli, [
    '--bundle', bundlePath,
    '--bundle', bundlePath,
    '--expected-authority-digest', expected,
  ]);
  assert.equal(duplicate.code, 2);
  assert.equal(duplicate.stderr, '');
  assert.equal(JSON.parse(duplicate.stdout).error.code, 'linked-proof.input-invalid');

  const finalNames = (await readdir(fixture.temporaryRoot))
    .filter((name) => !['bundle.json', 'reject-bundle.json'].includes(name))
    .sort();
  assert.deepEqual(finalNames, initialNames);
});

test('evaluation recomputation remains authoritative after internal re-signing', () => {
  const evaluation = clone(artifacts.acceptedEvaluation);
  evaluation.evaluation.decision = 'reject';
  resignEvaluation(evaluation);
  expectCode(() => build(
    artifacts.auth,
    artifacts.anchoredPlan,
    artifacts.evidence,
    evaluation,
  ),
    'linked-proof.artifact-invalid');
});
