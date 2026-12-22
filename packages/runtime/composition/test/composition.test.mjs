/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFile as execFileCallback} from 'node:child_process';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import test from 'node:test';

import {
  captureGitTransition,
  captureGitWorktreeTransition,
} from '@proof-carrying-workflows/git-adapter';
import {evaluate, stableStringify} from '@proof-carrying-workflows/kernel';
import {artifactDigest, artifactPreimage} from '../src/artifact.mjs';
import {composeGitEvaluation, CompositionError, verifyEvaluationArtifact} from '../src/index.mjs';

const execFile = promisify(execFileCallback);
const composeCli = new URL('../src/compose-cli.mjs', import.meta.url).pathname;
const verifyCli = new URL('../src/verify-cli.mjs', import.meta.url).pathname;

async function git(repositoryPath, args) {
  return execFile('git', ['-C', repositoryPath, ...args], {
    env: {...process.env, GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C'},
    encoding: 'utf8',
  });
}

async function fixture() {
  const repositoryPath = await mkdtemp(join(tmpdir(), 'pcw-composition-'));
  await git(repositoryPath, ['init', '-q']);
  await git(repositoryPath, ['config', 'user.name', 'Fixture']);
  await git(repositoryPath, ['config', 'user.email', 'fixture@example.invalid']);
  await mkdir(join(repositoryPath, 'src'));
  await writeFile(join(repositoryPath, 'src', 'app.mjs'), 'export const value = 1;\n');
  await writeFile(join(repositoryPath, 'README.md'), '# Fixture\n');
  await git(repositoryPath, ['add', '.']);
  await git(repositoryPath, ['commit', '-qm', 'baseline']);
  return repositoryPath;
}

function authorization(baselineSnapshot, overrides = {}) {
  return {
    version: '1',
    id: 'owner:authorized-work',
    baselineSnapshot,
    allowedPathSelectors: [{kind: 'glob', value: '**'}],
    deniedPathSelectors: [],
    allowedActions: ['add', 'delete', 'modify'],
    requiredEvidence: [],
    ...overrides,
  };
}

function claims(items = []) {
  return {version: '1', claims: items};
}

function request(capture, baselineSnapshot, overrides = {}) {
  return {
    version: '1',
    capture,
    authorization: authorization(baselineSnapshot),
    evidence: {version: '1', records: []},
    claims: claims(),
    ...overrides,
  };
}

function clone(value) {
  return structuredClone(value);
}

function resign(artifact) {
  artifact.integrity.digest = artifactDigest(artifactPreimage(artifact));
  return artifact;
}

async function runNode(script, args) {
  try {
    const result = await execFile(process.execPath, [script, ...args], {encoding: 'utf8'});
    return {code: 0, stderr: result.stderr, stdout: result.stdout};
  } catch (error) {
    return {code: error.code, stderr: error.stderr, stdout: error.stdout};
  }
}

async function writeInputs(root, values) {
  const paths = {};
  for (const [name, value] of Object.entries(values)) {
    paths[name] = join(root, `${name}.json`);
    await writeFile(paths[name], stableStringify(value));
  }
  return paths;
}

test('composes and verifies clean and dirty working-tree captures', async () => {
  const repositoryPath = await fixture();
  try {
    const cleanCapture = await captureGitWorktreeTransition({repositoryPath, baselineRevision: 'HEAD'});
    const clean = await composeGitEvaluation(request(
      {mode: 'working-tree', repositoryPath, baselineRevision: 'HEAD'},
      cleanCapture.repositoryState.baselineSnapshot,
    ));
    assert.equal(clean.evaluation.decision, 'accept');
    assert.equal(clean.capture.repositoryState.resultSnapshot, clean.capture.repositoryState.baselineSnapshot);
    assert.equal(verifyEvaluationArtifact(clean).valid, true);

    await writeFile(join(repositoryPath, 'src', 'app.mjs'), 'export const value = 2;\n');
    await writeFile(join(repositoryPath, 'new?.txt'), 'literal wildcard\n');
    const dirty = await composeGitEvaluation(request(
      {mode: 'working-tree', repositoryPath, baselineRevision: 'HEAD'},
      cleanCapture.repositoryState.baselineSnapshot,
    ));
    assert.match(dirty.capture.repositoryState.resultSnapshot, /^git-worktree:sha256:[0-9a-f]{64}$/u);
    assert.deepEqual(dirty.evaluation.changes, [
      {action: 'add', path: 'new?.txt'},
      {action: 'modify', path: 'src/app.mjs'},
    ]);
    assert.equal(verifyEvaluationArtifact(dirty).decision, 'accept');
  } finally {
    await rm(repositoryPath, {recursive: true, force: true});
  }
});

test('records an out-of-scope reject and invalidates a baseline claim', async () => {
  const repositoryPath = await fixture();
  try {
    const baseline = await captureGitWorktreeTransition({repositoryPath, baselineRevision: 'HEAD'});
    await writeFile(join(repositoryPath, 'src', 'app.mjs'), 'changed\n');
    const artifact = await composeGitEvaluation(request(
      {mode: 'working-tree', repositoryPath, baselineRevision: 'HEAD'},
      baseline.repositoryState.baselineSnapshot,
      {
        authorization: authorization(baseline.repositoryState.baselineSnapshot, {
          allowedPathSelectors: [{kind: 'glob', value: 'docs/**'}],
        }),
        claims: claims([{
          id: 'source-reviewed',
          state: 'current',
          snapshot: baseline.repositoryState.baselineSnapshot,
          pathDependencySelectors: [{kind: 'glob', value: 'src/**'}],
        }]),
      },
    ));
    assert.equal(artifact.evaluation.decision, 'reject');
    assert.equal(artifact.evaluation.claims[0].status, 'invalidated');
    assert.equal(verifyEvaluationArtifact(artifact).decision, 'reject');
  } finally {
    await rm(repositoryPath, {recursive: true, force: true});
  }
});

test('composes committed revisions without retaining caller ref spelling', async () => {
  const repositoryPath = await fixture();
  try {
    const baselineCommit = (await git(repositoryPath, ['rev-parse', 'HEAD'])).stdout.trim();
    await writeFile(join(repositoryPath, 'README.md'), '# Changed\n');
    await git(repositoryPath, ['add', 'README.md']);
    await git(repositoryPath, ['commit', '-qm', 'result']);
    const captured = await captureGitTransition({
      repositoryPath,
      baselineRevision: `${baselineCommit}^{commit}`,
      resultRevision: 'HEAD',
    });
    const artifact = await composeGitEvaluation(request(
      {
        mode: 'committed-revisions',
        repositoryPath,
        baselineRevision: `${baselineCommit}^{commit}`,
        resultRevision: 'HEAD',
      },
      captured.repositoryState.baselineSnapshot,
    ));
    assert.equal(artifact.capture.captureMode, 'committed-revisions');
    assert.equal(verifyEvaluationArtifact(artifact).valid, true);
    const serialized = stableStringify(artifact);
    assert.equal(serialized.includes(repositoryPath), false);
    assert.equal(serialized.includes(`${baselineCommit}^{commit}`), false);
    assert.equal(serialized.includes('"HEAD"'), false);
  } finally {
    await rm(repositoryPath, {recursive: true, force: true});
  }
});

test('evaluates passing, failed, missing, and stale required evidence', async () => {
  const repositoryPath = await fixture();
  try {
    const capture = await captureGitWorktreeTransition({repositoryPath, baselineRevision: 'HEAD'});
    const base = request(
      {mode: 'working-tree', repositoryPath, baselineRevision: 'HEAD'},
      capture.repositoryState.baselineSnapshot,
      {authorization: authorization(capture.repositoryState.baselineSnapshot, {requiredEvidence: ['tests']})},
    );
    const cases = [
      [{id: 'tests', result: 'pass', resultSnapshot: capture.repositoryState.resultSnapshot}, 'accept', 'passing'],
      [{id: 'tests', result: 'fail', resultSnapshot: capture.repositoryState.resultSnapshot}, 'reject', 'failed'],
      [null, 'reject', 'missing'],
      [{id: 'tests', result: 'pass', resultSnapshot: 'git-tree:sha1:0000000000000000000000000000000000000000'}, 'reject', 'stale'],
    ];
    for (const [record, decision, status] of cases) {
      const artifact = await composeGitEvaluation({
        ...base,
        evidence: {version: '1', records: record === null ? [] : [record]},
      });
      assert.equal(artifact.evaluation.decision, decision);
      assert.equal(artifact.evaluation.evidence[0].status, status);
      assert.equal(verifyEvaluationArtifact(artifact).valid, true);
    }
  } finally {
    await rm(repositoryPath, {recursive: true, force: true});
  }
});

test('accepts required evidence bound to a dirty captured result', async () => {
  const repositoryPath = await fixture();
  try {
    const baseline = await captureGitWorktreeTransition({repositoryPath, baselineRevision: 'HEAD'});
    await writeFile(join(repositoryPath, 'src', 'app.mjs'), 'dirty evidence target\n');
    const dirty = await captureGitWorktreeTransition({repositoryPath, baselineRevision: 'HEAD'});
    const artifact = await composeGitEvaluation(request(
      {mode: 'working-tree', repositoryPath, baselineRevision: 'HEAD'},
      baseline.repositoryState.baselineSnapshot,
      {
        authorization: authorization(baseline.repositoryState.baselineSnapshot, {
          requiredEvidence: ['tests'],
        }),
        evidence: {version: '1', records: [{
          id: 'tests',
          result: 'pass',
          resultSnapshot: dirty.repositoryState.resultSnapshot,
        }]},
      },
    ));
    assert.equal(artifact.evaluation.decision, 'accept');
    assert.equal(artifact.evaluation.evidence[0].status, 'passing');
  } finally {
    await rm(repositoryPath, {recursive: true, force: true});
  }
});

test('normalizes set-like inputs and is independent of ref spelling and staging layout', async () => {
  const repositoryPath = await fixture();
  try {
    const baseline = await captureGitWorktreeTransition({repositoryPath, baselineRevision: 'HEAD'});
    await writeFile(join(repositoryPath, 'new.txt'), 'new\n');
    const baseAuthorization = authorization(baseline.repositoryState.baselineSnapshot, {
      allowedPathSelectors: [{kind: 'glob', value: 'src/**'}, {kind: 'path', value: 'new.txt'}],
      allowedActions: ['modify', 'add', 'delete'],
      requiredEvidence: ['lint', 'tests'],
    });
    const baseClaims = claims([
      {id: 'z', state: 'current', snapshot: baseline.repositoryState.baselineSnapshot, pathDependencySelectors: [{kind: 'glob', value: 'z/**'}, {kind: 'path', value: 'new.txt'}]},
      {id: 'a', state: 'stale', snapshot: baseline.repositoryState.baselineSnapshot, pathDependencySelectors: []},
    ]);
    const records = [
      {id: 'tests', result: 'pass', resultSnapshot: baseline.repositoryState.baselineSnapshot},
      {id: 'lint', result: 'pass', resultSnapshot: baseline.repositoryState.baselineSnapshot},
    ];
    const firstRequest = request(
      {mode: 'working-tree', repositoryPath, baselineRevision: 'HEAD'},
      baseline.repositoryState.baselineSnapshot,
      {authorization: baseAuthorization, evidence: {version: '1', records}, claims: baseClaims},
    );
    // Evidence is deliberately stale after the add, but that is a valid deterministic reject.
    const first = await composeGitEvaluation(firstRequest);
    await git(repositoryPath, ['add', 'new.txt']);
    const second = await composeGitEvaluation({
      ...firstRequest,
      capture: {mode: 'working-tree', repositoryPath, baselineRevision: 'HEAD^{commit}'},
      authorization: {
        ...baseAuthorization,
        allowedPathSelectors: [...baseAuthorization.allowedPathSelectors].reverse(),
        allowedActions: [...baseAuthorization.allowedActions].reverse(),
        requiredEvidence: [...baseAuthorization.requiredEvidence].reverse(),
      },
      evidence: {version: '1', records: [...records].reverse()},
      claims: {version: '1', claims: [...baseClaims.claims].reverse().map((claim) => ({
        ...claim,
        pathDependencySelectors: [...claim.pathDependencySelectors].reverse(),
      }))},
    });
    assert.equal(stableStringify(first), stableStringify(second));
  } finally {
    await rm(repositoryPath, {recursive: true, force: true});
  }
});

test('verifies offline after the fixture repository is removed', async () => {
  const repositoryPath = await fixture();
  const capture = await captureGitWorktreeTransition({repositoryPath, baselineRevision: 'HEAD'});
  const artifact = await composeGitEvaluation(request(
    {mode: 'working-tree', repositoryPath, baselineRevision: 'HEAD'},
    capture.repositoryState.baselineSnapshot,
  ));
  await rm(repositoryPath, {recursive: true, force: true});
  assert.deepEqual(verifyEvaluationArtifact(artifact), {
    artifactDigest: artifact.integrity.digest,
    decision: 'accept',
    valid: true,
    version: '1',
  });
});

test('rejects integrity tampering', async () => {
  const repositoryPath = await fixture();
  try {
    const capture = await captureGitWorktreeTransition({repositoryPath, baselineRevision: 'HEAD'});
    const artifact = await composeGitEvaluation(request(
      {mode: 'working-tree', repositoryPath, baselineRevision: 'HEAD'},
      capture.repositoryState.baselineSnapshot,
    ));
    artifact.evaluation.decision = 'reject';
    assert.throws(() => verifyEvaluationArtifact(artifact), (error) =>
      error instanceof CompositionError && error.code === 'composition.integrity-mismatch');
  } finally {
    await rm(repositoryPath, {recursive: true, force: true});
  }
});

test('rejects self-resigned evaluation, capture, evidence, and provenance inconsistencies', async () => {
  const repositoryPath = await fixture();
  try {
    const baseline = await captureGitWorktreeTransition({repositoryPath, baselineRevision: 'HEAD'});
    await writeFile(join(repositoryPath, 'src', 'app.mjs'), 'changed\n');
    const artifact = await composeGitEvaluation(request(
      {mode: 'working-tree', repositoryPath, baselineRevision: 'HEAD'},
      baseline.repositoryState.baselineSnapshot,
    ));

    const evaluationMismatch = clone(artifact);
    evaluationMismatch.evaluation.decision = 'reject';
    assert.throws(() => verifyEvaluationArtifact(resign(evaluationMismatch)), {code: 'composition.evaluation-mismatch'});

    const endpointMismatch = clone(artifact);
    endpointMismatch.evaluationInput.repositoryState.resultSnapshot = endpointMismatch.evaluationInput.repositoryState.baselineSnapshot;
    endpointMismatch.evaluationInput.changeSet.resultSnapshot = endpointMismatch.evaluationInput.repositoryState.baselineSnapshot;
    endpointMismatch.evaluationInput.changeSet.changes = [];
    endpointMismatch.evaluation = evaluate(endpointMismatch.evaluationInput);
    assert.throws(() => verifyEvaluationArtifact(resign(endpointMismatch)), {code: 'composition.capture-mismatch'});

    const adapterEvidence = clone(artifact);
    adapterEvidence.capture.changeSet.evidence.push({
      id: 'tests', result: 'pass', resultSnapshot: adapterEvidence.capture.repositoryState.resultSnapshot,
    });
    assert.throws(() => verifyEvaluationArtifact(resign(adapterEvidence)), {code: 'composition.capture-mismatch'});

    const detailed = clone(artifact);
    detailed.capture.provenance.result.detailedEntries[0].mode = '100755';
    assert.throws(() => verifyEvaluationArtifact(resign(detailed)), {code: 'composition.capture-mismatch'});

    for (const [field, value] of [
      ['path', 'src/other.mjs'],
      ['action', 'add'],
      ['contentDigest', `sha256:${'f'.repeat(64)}`],
    ]) {
      const entryMismatch = clone(artifact);
      entryMismatch.capture.provenance.result.detailedEntries[0][field] = value;
      assert.throws(() => verifyEvaluationArtifact(resign(entryMismatch)), {
        code: 'composition.capture-mismatch',
      });
    }

    const resultDigest = clone(artifact);
    resultDigest.capture.repositoryState.resultSnapshot = `git-worktree:sha256:${'0'.repeat(64)}`;
    resultDigest.capture.changeSet.resultSnapshot = resultDigest.capture.repositoryState.resultSnapshot;
    resultDigest.evaluationInput.repositoryState.resultSnapshot = resultDigest.capture.repositoryState.resultSnapshot;
    resultDigest.evaluationInput.changeSet.resultSnapshot = resultDigest.capture.repositoryState.resultSnapshot;
    resultDigest.evaluation = evaluate(resultDigest.evaluationInput);
    assert.throws(() => verifyEvaluationArtifact(resign(resultDigest)), {code: 'composition.capture-mismatch'});

    const noncanonicalInput = clone(artifact);
    noncanonicalInput.evaluationInput.authorization.allowedActions.reverse();
    assert.throws(() => verifyEvaluationArtifact(resign(noncanonicalInput)), {
      code: 'composition.artifact-invalid',
    });
  } finally {
    await rm(repositoryPath, {recursive: true, force: true});
  }
});

test('rejects committed provenance mismatch and unknown artifact fields', async () => {
  const repositoryPath = await fixture();
  try {
    const captured = await captureGitTransition({repositoryPath, baselineRevision: 'HEAD', resultRevision: 'HEAD'});
    const artifact = await composeGitEvaluation(request(
      {mode: 'committed-revisions', repositoryPath, baselineRevision: 'HEAD', resultRevision: 'HEAD'},
      captured.repositoryState.baselineSnapshot,
    ));
    const mismatch = clone(artifact);
    mismatch.capture.provenance.baseline.treeObjectId = '0'.repeat(40);
    assert.throws(() => verifyEvaluationArtifact(resign(mismatch)), {code: 'composition.capture-mismatch'});
    const extra = clone(artifact);
    extra.localPath = repositoryPath;
    assert.throws(() => verifyEvaluationArtifact(resign(extra)), {code: 'composition.artifact-invalid'});
    const version = clone(artifact);
    version.version = '2';
    assert.throws(() => verifyEvaluationArtifact(resign(version)), {code: 'composition.artifact-invalid'});
    const format = clone(artifact);
    format.format = 'another-format';
    assert.throws(() => verifyEvaluationArtifact(resign(format)), {code: 'composition.artifact-invalid'});
  } finally {
    await rm(repositoryPath, {recursive: true, force: true});
  }
});

test('strictly rejects request extras, legacy fields, and mode-inapplicable options before capture', async () => {
  const invalid = request(
    {mode: 'working-tree', repositoryPath: '/does/not/matter', baselineRevision: 'HEAD'},
    'git-tree:sha1:0000000000000000000000000000000000000000',
  );
  await assert.rejects(composeGitEvaluation({...invalid, extra: true}), {code: 'composition.input-invalid'});
  await assert.rejects(composeGitEvaluation({...invalid, capture: {...invalid.capture, resultRevision: 'HEAD'}}), {
    code: 'composition.input-invalid',
  });
  await assert.rejects(composeGitEvaluation({
    ...invalid,
    authorization: {...invalid.authorization, allowedPaths: ['**']},
  }), {code: 'composition.input-invalid'});
  await assert.rejects(composeGitEvaluation({
    ...invalid,
    authorization: {
      ...invalid.authorization,
      allowedActions: ['modify', 'modify'],
    },
  }), {code: 'composition.input-invalid'});
});

test('composition does not mutate index, status, or tracked bytes', async () => {
  const repositoryPath = await fixture();
  try {
    const capture = await captureGitWorktreeTransition({repositoryPath, baselineRevision: 'HEAD'});
    await writeFile(join(repositoryPath, 'src', 'app.mjs'), 'dirty\n');
    const indexPath = join(repositoryPath, '.git', 'index');
    const beforeIndex = createHash('sha256').update(await readFile(indexPath)).digest('hex');
    const beforeStatus = (await git(repositoryPath, ['status', '--porcelain=v1', '-z'])).stdout;
    const beforeBytes = await readFile(join(repositoryPath, 'src', 'app.mjs'));
    await composeGitEvaluation(request(
      {mode: 'working-tree', repositoryPath, baselineRevision: 'HEAD'},
      capture.repositoryState.baselineSnapshot,
    ));
    assert.equal(createHash('sha256').update(await readFile(indexPath)).digest('hex'), beforeIndex);
    assert.equal((await git(repositoryPath, ['status', '--porcelain=v1', '-z'])).stdout, beforeStatus);
    assert.deepEqual(await readFile(join(repositoryPath, 'src', 'app.mjs')), beforeBytes);
  } finally {
    await rm(repositoryPath, {recursive: true, force: true});
  }
});

test('compose CLI distinguishes accept, valid reject, and redacted errors', async () => {
  const repositoryPath = await fixture();
  try {
    const capture = await captureGitWorktreeTransition({repositoryPath, baselineRevision: 'HEAD'});
    const files = await writeInputs(repositoryPath, {
      authorization: authorization(capture.repositoryState.baselineSnapshot),
      evidence: {version: '1', records: []},
      claims: claims(),
    });
    const args = [
      '--capture', 'working-tree', '--repository', repositoryPath, '--baseline', 'HEAD',
      '--authorization', files.authorization, '--evidence', files.evidence, '--claims', files.claims,
    ];
    const accept = await runNode(composeCli, args);
    assert.equal(accept.code, 0);
    assert.equal(accept.stderr, '');

    await writeFile(files.authorization, stableStringify(authorization(capture.repositoryState.baselineSnapshot, {
      allowedPathSelectors: [],
    })));
    await writeFile(join(repositoryPath, 'new.txt'), 'new\n');
    const reject = await runNode(composeCli, args);
    assert.equal(reject.code, 1);
    assert.equal(JSON.parse(reject.stdout).evaluation.decision, 'reject');

    const missing = `${repositoryPath}/private-input.json`;
    const failed = await runNode(composeCli, args.map((value) => value === files.claims ? missing : value));
    assert.equal(failed.code, 2);
    assert.equal(failed.stderr, '');
    assert.equal(failed.stdout.includes(repositoryPath), false);
    assert.equal(failed.stdout.includes(missing), false);
  } finally {
    await rm(repositoryPath, {recursive: true, force: true});
  }
});

test('verify CLI accepts valid accept and reject artifacts, then redacts invalid file errors', async () => {
  const repositoryPath = await fixture();
  try {
    const capture = await captureGitWorktreeTransition({repositoryPath, baselineRevision: 'HEAD'});
    const acceptArtifact = await composeGitEvaluation(request(
      {mode: 'working-tree', repositoryPath, baselineRevision: 'HEAD'},
      capture.repositoryState.baselineSnapshot,
    ));
    const acceptPath = join(repositoryPath, 'accept-artifact.json');
    await writeFile(acceptPath, stableStringify(acceptArtifact));
    const accepted = await runNode(verifyCli, ['--artifact', acceptPath]);
    assert.equal(accepted.code, 0);
    assert.equal(JSON.parse(accepted.stdout).decision, 'accept');

    await writeFile(join(repositoryPath, 'new.txt'), 'new\n');
    const rejectArtifact = await composeGitEvaluation(request(
      {mode: 'working-tree', repositoryPath, baselineRevision: 'HEAD'},
      capture.repositoryState.baselineSnapshot,
      {authorization: authorization(capture.repositoryState.baselineSnapshot, {allowedPathSelectors: []})},
    ));
    const rejectPath = join(repositoryPath, 'reject-artifact.json');
    await writeFile(rejectPath, stableStringify(rejectArtifact));
    const rejected = await runNode(verifyCli, ['--artifact', rejectPath]);
    assert.equal(rejected.code, 0);
    assert.equal(JSON.parse(rejected.stdout).decision, 'reject');

    const tamperedPath = join(repositoryPath, 'tampered-artifact.json');
    const tampered = clone(acceptArtifact);
    tampered.evaluation.decision = 'reject';
    await writeFile(tamperedPath, stableStringify(tampered));
    const invalid = await runNode(verifyCli, ['--artifact', tamperedPath]);
    assert.equal(invalid.code, 2);
    assert.equal(invalid.stderr, '');
    assert.equal(invalid.stdout.includes(tamperedPath), false);

    const privatePath = join(repositoryPath, 'absent-private-artifact.json');
    const failed = await runNode(verifyCli, ['--artifact', privatePath]);
    assert.equal(failed.code, 2);
    assert.equal(failed.stderr, '');
    assert.equal(failed.stdout.includes(privatePath), false);
  } finally {
    await rm(repositoryPath, {recursive: true, force: true});
  }
});
