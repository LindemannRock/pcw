/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFile as execFileCallback} from 'node:child_process';
import {createHash, generateKeyPairSync} from 'node:crypto';
import {readFile, readdir, writeFile} from 'node:fs/promises';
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
} from '@proof-carrying-workflows/linked-proof';
import {
  AuthenticatedProvenanceError,
  computeTrustPolicyDigest,
  createEvidenceAttestation,
  keyIdFromPublicKey,
  publicKeyRecordFromKey,
  verifyEvidenceAttestation,
  verifyLinkedProofWithEvidenceAttestation,
} from '../src/index.mjs';
import {createFixture, nodeCheck} from './support.mjs';

const execFile = promisify(execFileCallback);
const verifyCli = new URL('../src/verify-cli.mjs', import.meta.url).pathname;
const BANNED_VERIFIER_IMPORTS = new Set([
  'node:child_process',
  'node:cluster',
  'node:dgram',
  'node:dns',
  'node:fs',
  'node:fs/promises',
  'node:http',
  'node:http2',
  'node:https',
  'node:net',
  'node:tls',
]);

let fixture;
let state;

function clone(value) {
  return structuredClone(value);
}

function importSpecifiers(source) {
  return [
    ...source.matchAll(
      /(?:import|export)\s+(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/gu,
    ),
    ...source.matchAll(/import\s*\(\s*['"]([^'"]+)['"]\s*\)/gu),
  ].map((match) => match[1]);
}

function authorization(baselineSnapshot, overrides = {}) {
  return {
    version: '1',
    id: 'authorization:authenticated-provenance',
    baselineSnapshot,
    allowedPathSelectors: [{kind: 'glob', value: '**'}],
    deniedPathSelectors: [],
    allowedActions: ['add', 'delete', 'modify'],
    requiredEvidence: ['tests'],
    ...overrides,
  };
}

function policyKey(publicKey, overrides = {}) {
  return {
    keyId: keyIdFromPublicKey(publicKey),
    algorithm: 'ed25519',
    publicKey: publicKeyRecordFromKey(publicKey),
    roles: ['evidence-runner'],
    status: 'active',
    ...overrides,
  };
}

function policy(keys, overrides = {}) {
  return {
    version: '1',
    format: 'proof-carrying-workflows.evidence-runner-trust-policy',
    id: 'policy:test',
    generation: 1,
    keys,
    ...overrides,
  };
}

function planSummary(plan) {
  return {id: plan.id, fullPlanDigest: digestValue(plan)};
}

function digestValue(value) {
  return `sha256:${createHash('sha256').update(stableStringify(value), 'utf8').digest('hex')}`;
}

function authorityDigest(auth, summary) {
  return computeLinkedAuthorityDigest({
    version: '1',
    authorization: auth,
    evidencePlan: summary,
  });
}

function bundle(auth, summary, evidenceArtifact, evaluationArtifact) {
  const expectedAuthorityDigest = authorityDigest(auth, summary);
  return {
    expectedAuthorityDigest,
    value: createLinkedProofBundle({
      version: '1',
      authorization: auth,
      evidencePlan: summary,
      expectedAuthorityDigest,
      evidenceArtifact,
      evaluationArtifact,
    }),
  };
}

function attest(
  evidenceArtifact = state.evidence,
  expectedLinkedAuthorityDigest = state.accepted.expectedAuthorityDigest,
  trustPolicy = state.policy,
  expectedTrustPolicyDigest = state.policyDigest,
  privateKey = state.runner.privateKey,
) {
  return createEvidenceAttestation({
    version: '1',
    evidenceArtifact,
    expectedLinkedAuthorityDigest,
    trustPolicy,
    expectedTrustPolicyDigest,
    privateKey,
  });
}

function verifyAttestation(
  attestation,
  evidenceArtifact = state.evidence,
  expectedLinkedAuthorityDigest = state.accepted.expectedAuthorityDigest,
  trustPolicy = state.policy,
  expectedTrustPolicyDigest = state.policyDigest,
) {
  return verifyEvidenceAttestation(attestation, {
    evidenceArtifact,
    expectedLinkedAuthorityDigest,
    trustPolicy,
    expectedTrustPolicyDigest,
  });
}

function verifyBundle(
  linkedProofBundle,
  evidenceAttestation,
  expectedLinkedAuthorityDigest = state.accepted.expectedAuthorityDigest,
  trustPolicy = state.policy,
  expectedTrustPolicyDigest = state.policyDigest,
) {
  return verifyLinkedProofWithEvidenceAttestation({linkedProofBundle, evidenceAttestation}, {
    expectedLinkedAuthorityDigest,
    trustPolicy,
    expectedTrustPolicyDigest,
  });
}

function expectCode(callback, codes) {
  assert.throws(callback, (error) => {
    assert.equal(error instanceof AuthenticatedProvenanceError, true);
    assert.equal([codes].flat().includes(error.code), true, error.code);
    assert.equal(error.message.includes('/'), false);
    return true;
  });
}

function resignEvidence(artifact) {
  const {version, format, plan, candidate, evidenceRecords, checks} = artifact;
  artifact.integrity.digest = digestValue({version, format, plan, candidate, evidenceRecords, checks});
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

async function writeJson(name, value) {
  const path = join(fixture.temporaryRoot, name);
  await writeFile(path, stableStringify(value));
  return path;
}

before(async () => {
  fixture = await createFixture();
  await writeFile(join(fixture.repositoryPath, 'src/value.txt'), 'authenticated candidate\n');
  const check = await nodeCheck({id: 'tests'});
  const plan = {
    version: '1',
    id: 'plan:authenticated-provenance',
    authorizationId: 'authorization:authenticated-provenance',
    baselineSnapshot: fixture.baselineSnapshot,
    checks: [check],
  };
  const summary = planSummary(plan);
  const evidence = await runGitEvidence({
    repositoryPath: fixture.repositoryPath,
    baselineRevision: 'HEAD',
    plan,
  });
  const auth = authorization(fixture.baselineSnapshot);
  const records = evidenceRecordsFromArtifact(evidence);
  const acceptedEvaluation = await composeGitEvaluation({
    version: '1',
    capture: {
      mode: 'working-tree',
      repositoryPath: fixture.repositoryPath,
      baselineRevision: 'HEAD',
    },
    authorization: auth,
    evidence: {version: '1', records},
    claims: {version: '1', claims: []},
  });
  const rejectedAuth = authorization(fixture.baselineSnapshot, {
    allowedPathSelectors: [{kind: 'glob', value: 'docs/**'}],
  });
  const rejectedEvaluation = await composeGitEvaluation({
    version: '1',
    capture: {
      mode: 'working-tree',
      repositoryPath: fixture.repositoryPath,
      baselineRevision: 'HEAD',
    },
    authorization: rejectedAuth,
    evidence: {version: '1', records},
    claims: {version: '1', claims: []},
  });
  const runner = generateKeyPairSync('ed25519');
  const alternate = generateKeyPairSync('ed25519');
  const attacker = generateKeyPairSync('ed25519');
  const trustPolicy = policy([policyKey(runner.publicKey)]);
  state = {
    runner,
    alternate,
    attacker,
    auth,
    rejectedAuth,
    plan,
    summary,
    evidence,
    acceptedEvaluation,
    rejectedEvaluation,
    accepted: bundle(auth, summary, evidence, acceptedEvaluation),
    rejected: bundle(rejectedAuth, summary, evidence, rejectedEvaluation),
    policy: trustPolicy,
    policyDigest: computeTrustPolicyDigest(trustPolicy),
  };
  state.attestation = attest();
});

after(async () => {
  await fixture.cleanup();
});

test('verifies a linked proof with an evidence attestation without conflating the evaluation decision', () => {
  const result = verifyBundle(state.accepted.value, state.attestation);
  assert.deepEqual({
    linked: result.linkedProofStructurallyValid,
    attestation: result.attestationValid,
    signature: result.signatureValid,
    policy: result.policyAuthorized,
    decision: result.evaluationDecision,
  }, {
    linked: true,
    attestation: true,
    signature: true,
    policy: true,
    decision: 'accept',
  });
  assert.equal(Object.hasOwn(result, 'trusted'), false);
  assert.equal(Object.hasOwn(result, 'approved'), false);
});

test('keeps a rejected evaluation cryptographically and policy valid', () => {
  const rejectedAttestation = attest(
    state.evidence,
    state.rejected.expectedAuthorityDigest,
  );
  const result = verifyBundle(
    state.rejected.value,
    rejectedAttestation,
    state.rejected.expectedAuthorityDigest,
  );
  assert.equal(result.signatureValid, true);
  assert.equal(result.policyAuthorized, true);
  assert.equal(result.evaluationDecision, 'reject');
});

test('documents that the evidence attestation does not sign non-subject evaluation or bundle fields', async () => {
  const alternateEvaluation = await composeGitEvaluation({
    version: '1',
    capture: {
      mode: 'working-tree',
      repositoryPath: fixture.repositoryPath,
      baselineRevision: 'HEAD',
    },
    authorization: state.auth,
    evidence: {version: '1', records: evidenceRecordsFromArtifact(state.evidence)},
    claims: {
      version: '1',
      claims: [{
        id: 'claim:alternate',
        state: 'current',
        snapshot: fixture.baselineSnapshot,
        pathDependencySelectors: [{kind: 'glob', value: 'src/**'}],
      }],
    },
  });
  const alternateBundle = bundle(
    state.auth,
    state.summary,
    state.evidence,
    alternateEvaluation,
  );
  assert.notEqual(
    alternateBundle.value.integrity.digest,
    state.accepted.value.integrity.digest,
  );
  const result = verifyBundle(alternateBundle.value, state.attestation);
  assert.equal(result.signatureValid, true);
  assert.equal(result.linkedProofStructurallyValid, true);
  assert.equal(result.evaluationDecision, 'accept');
});

test('derives deterministic key IDs, policy digests, and Ed25519 attestations', () => {
  assert.equal(
    keyIdFromPublicKey(state.runner.publicKey),
    keyIdFromPublicKey(state.runner.publicKey),
  );
  assert.equal(computeTrustPolicyDigest(state.policy), state.policyDigest);
  assert.equal(stableStringify(attest()), stableStringify(attest()));
});

test('canonicalizes the policy key set while enforcing exact key records', () => {
  const first = policyKey(state.runner.publicKey);
  const second = policyKey(state.alternate.publicKey);
  assert.equal(
    computeTrustPolicyDigest(policy([first, second])),
    computeTrustPolicyDigest(policy([second, first])),
  );
  for (const malformed of [
    policy([{...first, unknown: true}]),
    {...state.policy, unknown: true},
    policy([first, first]),
  ]) {
    expectCode(
      () => computeTrustPolicyDigest(malformed),
      'authenticated-provenance.input-invalid',
    );
  }
});

test('rejects wrong, revoked, and role-missing keys', () => {
  expectCode(
    () => attest(
      state.evidence,
      state.accepted.expectedAuthorityDigest,
      state.policy,
      state.policyDigest,
      state.alternate.privateKey,
    ),
    'authenticated-provenance.key-unauthorized',
  );
  const revoked = policy([policyKey(state.runner.publicKey, {status: 'revoked'})]);
  expectCode(
    () => attest(
      state.evidence,
      state.accepted.expectedAuthorityDigest,
      revoked,
      computeTrustPolicyDigest(revoked),
    ),
    'authenticated-provenance.key-unauthorized',
  );
  expectCode(
    () => computeTrustPolicyDigest(policy([
      policyKey(state.runner.publicKey, {roles: []}),
    ])),
    'authenticated-provenance.input-invalid',
  );
});

test('rejects malformed, noncanonical, mismatched, and non-Ed25519 public keys', () => {
  const key = policyKey(state.runner.publicKey);
  for (const badKey of [
    {...key, publicKey: {...key.publicKey, value: `${key.publicKey.value}=`}},
    {...key, publicKey: {...key.publicKey, value: 'not_der'}},
    {...key, keyId: policyKey(state.alternate.publicKey).keyId},
  ]) {
    expectCode(
      () => computeTrustPolicyDigest(policy([badKey])),
      'authenticated-provenance.input-invalid',
    );
  }
  const rsa = generateKeyPairSync('rsa', {modulusLength: 2048});
  expectCode(
    () => publicKeyRecordFromKey(rsa.publicKey),
    'authenticated-provenance.key-invalid',
  );
  const rsaValue = rsa.publicKey.export({format: 'der', type: 'spki'}).toString('base64url');
  expectCode(
    () => computeTrustPolicyDigest(policy([{
      ...key,
      publicKey: {format: 'spki-der-base64url', value: rsaValue},
    }])),
    'authenticated-provenance.input-invalid',
  );
});

test('rejects policy tampering, generation changes, and self-declared replacement policy', () => {
  const changed = policy([policyKey(state.runner.publicKey)], {generation: 2});
  expectCode(
    () => verifyAttestation(state.attestation, state.evidence,
      state.accepted.expectedAuthorityDigest, changed, state.policyDigest),
    'authenticated-provenance.policy-anchor-mismatch',
  );
  const replacement = policy([policyKey(state.attacker.publicKey)]);
  const attackerAttestation = attest(
    state.evidence,
    state.accepted.expectedAuthorityDigest,
    replacement,
    computeTrustPolicyDigest(replacement),
    state.attacker.privateKey,
  );
  expectCode(
    () => verifyAttestation(
      attackerAttestation,
      state.evidence,
      state.accepted.expectedAuthorityDigest,
      replacement,
      state.policyDigest,
    ),
    'authenticated-provenance.policy-anchor-mismatch',
  );
});

test('rejects signature, subject, and signer tampering', () => {
  const mutations = [
    (value) => { value.signature.value = `A${value.signature.value.slice(1)}`; },
    (value) => { value.subject.evidenceArtifactDigest = `sha256:${'0'.repeat(64)}`; },
    (value) => { value.subject.linkedAuthorityDigest = `sha256:${'0'.repeat(64)}`; },
    (value) => { value.subject.authorizationId = 'authorization:tampered'; },
    (value) => { value.subject.evidencePlan.id = 'plan:tampered'; },
    (value) => { value.subject.evidencePlan.fullPlanDigest = `sha256:${'0'.repeat(64)}`; },
    (value) => { value.subject.repositoryState.baselineSnapshot = 'external:tampered'; },
    (value) => { value.subject.repositoryState.resultSnapshot = 'external:tampered'; },
    (value) => { value.subject.evidenceRecordSetDigest = `sha256:${'0'.repeat(64)}`; },
    (value) => { value.signer.keyId = policyKey(state.alternate.publicKey).keyId; },
    (value) => { value.signer.role = 'other'; },
    (value) => { value.signer.algorithm = 'other'; },
    (value) => { value.signer.trustPolicy.id = 'policy:tampered'; },
    (value) => { value.signer.trustPolicy.generation = 2; },
    (value) => { value.signer.trustPolicy.digest = `sha256:${'0'.repeat(64)}`; },
  ];
  for (const mutate of mutations) {
    const changed = clone(state.attestation);
    mutate(changed);
    expectCode(
      () => verifyAttestation(changed),
      [
        'authenticated-provenance.attestation-invalid',
        'authenticated-provenance.key-unauthorized',
        'authenticated-provenance.policy-anchor-mismatch',
        'authenticated-provenance.signature-invalid',
        'authenticated-provenance.subject-mismatch',
      ],
    );
  }
});

test('rejects evidence, linked proof, authority, plan, snapshot, and record-set substitution', () => {
  const otherEvidence = resignEvidence(clone(state.evidence));
  otherEvidence.checks[0].stdout.digest = `sha256:${'1'.repeat(64)}`;
  resignEvidence(otherEvidence);
  expectCode(
    () => verifyAttestation(state.attestation, otherEvidence),
    'authenticated-provenance.subject-mismatch',
  );
  const changedAuthority = `sha256:${'2'.repeat(64)}`;
  expectCode(
    () => verifyAttestation(state.attestation, state.evidence, changedAuthority),
    'authenticated-provenance.subject-mismatch',
  );
  for (const mutate of [
    (value) => { value.plan.id = 'plan:substituted'; },
    (value) => { value.plan.fullPlanDigest = `sha256:${'3'.repeat(64)}`; },
    (value) => { value.candidate.repositoryState.resultSnapshot = 'external:substituted'; },
    (value) => { value.evidenceRecords[0].result = 'fail'; },
  ]) {
    const changed = clone(state.evidence);
    mutate(changed);
    resignEvidence(changed);
    expectCode(
      () => verifyAttestation(state.attestation, changed),
      [
        'authenticated-provenance.evidence-invalid',
        'authenticated-provenance.subject-mismatch',
      ],
    );
  }
  const alteredBundle = clone(state.accepted.value);
  alteredBundle.integrity.digest = `sha256:${'4'.repeat(64)}`;
  expectCode(
    () => verifyBundle(alteredBundle, state.attestation),
    'authenticated-provenance.linked-proof-invalid',
  );
});

test('stops the known unkeyed relabel-and-rehash attack without the trusted private key', () => {
  const forgedEvidence = clone(state.evidence);
  // The unkeyed artifact can relabel a fabricated check identity under the
  // authorized plan summary and recompute its public integrity digest.
  forgedEvidence.checks[0].checkDigest = `sha256:${'5'.repeat(64)}`;
  resignEvidence(forgedEvidence);
  const forged = bundle(
    state.auth,
    state.summary,
    forgedEvidence,
    state.acceptedEvaluation,
  );
  expectCode(
    () => verifyBundle(forged.value, state.attestation),
    'authenticated-provenance.subject-mismatch',
  );
});

test('rejects a forged artifact signed under an attacker-controlled replacement policy', () => {
  const forgedEvidence = clone(state.evidence);
  forgedEvidence.checks[0].stderr.digest = `sha256:${'6'.repeat(64)}`;
  resignEvidence(forgedEvidence);
  const forged = bundle(
    state.auth,
    state.summary,
    forgedEvidence,
    state.acceptedEvaluation,
  );
  const attackerPolicy = policy([policyKey(state.attacker.publicKey)]);
  const attackerPolicyDigest = computeTrustPolicyDigest(attackerPolicy);
  const attackerAttestation = attest(
    forgedEvidence,
    forged.expectedAuthorityDigest,
    attackerPolicy,
    attackerPolicyDigest,
    state.attacker.privateKey,
  );
  expectCode(
    () => verifyBundle(
      forged.value,
      attackerAttestation,
      forged.expectedAuthorityDigest,
      attackerPolicy,
      state.policyDigest,
    ),
    'authenticated-provenance.policy-anchor-mismatch',
  );
});

test('documents the trusted-key truth boundary: an authorized key can sign false but internally valid records', () => {
  const fabricated = clone(state.evidence);
  fabricated.checks[0].stdout.digest = `sha256:${'7'.repeat(64)}`;
  resignEvidence(fabricated);
  const fabricatedBundle = bundle(
    state.auth,
    state.summary,
    fabricated,
    state.acceptedEvaluation,
  );
  const fabricatedAttestation = attest(
    fabricated,
    fabricatedBundle.expectedAuthorityDigest,
  );
  const result = verifyBundle(fabricatedBundle.value, fabricatedAttestation);
  assert.equal(result.signatureValid, true);
  assert.equal(result.policyAuthorized, true);
  assert.equal(result.evaluationDecision, 'accept');
  assert.equal(Object.hasOwn(result, 'recordsTruthful'), false);
});

test('models rotation, revocation, and archived-policy verification without claiming latest policy', () => {
  const archivedResult = verifyAttestation(state.attestation);
  assert.equal(archivedResult.signatureValid, true);

  const current = policy([
    policyKey(state.runner.publicKey, {status: 'revoked'}),
    policyKey(state.alternate.publicKey),
  ], {generation: 2});
  const currentDigest = computeTrustPolicyDigest(current);
  expectCode(
    () => verifyAttestation(
      state.attestation,
      state.evidence,
      state.accepted.expectedAuthorityDigest,
      current,
      currentDigest,
    ),
    ['authenticated-provenance.policy-anchor-mismatch', 'authenticated-provenance.key-unauthorized'],
  );
  const currentAttestation = attest(
    state.evidence,
    state.accepted.expectedAuthorityDigest,
    current,
    currentDigest,
    state.alternate.privateKey,
  );
  assert.equal(verifyAttestation(
    currentAttestation,
    state.evidence,
    state.accepted.expectedAuthorityDigest,
    current,
    currentDigest,
  ).signatureValid, true);
  assert.equal(Object.hasOwn(archivedResult, 'latestPolicy'), false);
});

test('rejects unknown and missing fields plus malformed signatures and base64url', () => {
  for (const changed of [
    {...state.attestation, unknown: true},
    (() => { const value = clone(state.attestation); delete value.subject; return value; })(),
    {...state.attestation, signature: {encoding: 'base64url', value: 'abc='}},
    {...state.attestation, signature: {encoding: 'base64url', value: 'abc'}},
  ]) {
    expectCode(
      () => verifyAttestation(changed),
      'authenticated-provenance.attestation-invalid',
    );
  }
  expectCode(
    () => verifyEvidenceAttestation(state.attestation, {
      evidenceArtifact: state.evidence,
      expectedLinkedAuthorityDigest: state.accepted.expectedAuthorityDigest,
      trustPolicy: state.policy,
      expectedTrustPolicyDigest: state.policyDigest,
      unknown: true,
    }),
    'authenticated-provenance.input-invalid',
  );
});

test('does not serialize private key material in portable records, results, or errors', () => {
  const privatePem = state.runner.privateKey.export({format: 'pem', type: 'pkcs8'}).toString();
  const values = [
    state.attestation,
    state.policy,
    verifyAttestation(state.attestation),
    verifyBundle(state.accepted.value, state.attestation),
  ];
  for (const value of values) {
    const serialized = stableStringify(value);
    assert.equal(serialized.includes('PRIVATE KEY'), false);
    assert.equal(serialized.includes(privatePem), false);
  }
  try {
    attest(
      state.evidence,
      state.accepted.expectedAuthorityDigest,
      state.policy,
      state.policyDigest,
      state.alternate.privateKey,
    );
    assert.fail('expected unauthorized key');
  } catch (error) {
    assert.equal(JSON.stringify(error).includes('PRIVATE KEY'), false);
    assert.deepEqual(Object.keys(error.toJSON()), ['code', 'message']);
  }
});

test('capability import parser catches static, side-effect, export-from, and dynamic forms', () => {
  const detected = importSpecifiers(`
    import value from 'node:fs';
    import 'node:net';
    export {value} from 'node:http';
    export * from 'node:child_process';
    const module = import('node:https');
  `).sort();
  assert.deepEqual(detected, [
    'node:child_process',
    'node:fs',
    'node:http',
    'node:https',
    'node:net',
  ]);
  assert.equal(detected.every((specifier) => BANNED_VERIFIER_IMPORTS.has(specifier)), true);
});

test('offline verifier import graph excludes filesystem, process execution, repository, and network modules', async () => {
  const visited = new Set();
  const forbiddenRepositoryModules = [
    '/runtime/git-adapter/',
    '/composition/src/compose.mjs',
    '/evidence/src/execution.mjs',
    '/evidence/src/filesystem.mjs',
    '/evidence/src/run.mjs',
  ];
  async function visit(path) {
    const absolute = resolve(path);
    if (visited.has(absolute)) return;
    visited.add(absolute);
    assert.equal(
      forbiddenRepositoryModules.some((fragment) => absolute.includes(fragment)),
      false,
      absolute,
    );
    const source = await readFile(absolute, 'utf8');
    for (const specifier of importSpecifiers(source)) {
      assert.equal(
        BANNED_VERIFIER_IMPORTS.has(specifier),
        false,
        `${absolute} imports ${specifier}`,
      );
      if (specifier.startsWith('.')) {
        await visit(resolve(dirname(absolute), specifier));
      } else if (specifier.startsWith('@proof-carrying-workflows/')) {
        await visit(fileURLToPath(import.meta.resolve(specifier)));
      }
    }
  }
  await visit(new URL('../src/verify.mjs', import.meta.url).pathname);
});

test('verify-only CLI uses strict flags, JSON-only stdout, empty stderr, and performs no writes', async () => {
  const bundlePath = await writeJson('bundle.json', state.accepted.value);
  const attestationPath = await writeJson('attestation.json', state.attestation);
  const policyPath = await writeJson('policy.json', state.policy);
  const before = await readdir(fixture.temporaryRoot);
  const result = await runNode(verifyCli, [
    '--bundle', bundlePath,
    '--attestation', attestationPath,
    '--trust-policy', policyPath,
    '--expected-linked-authority-digest', state.accepted.expectedAuthorityDigest,
    '--expected-trust-policy-digest', state.policyDigest,
  ]);
  assert.equal(result.code, 0);
  assert.equal(result.stderr, '');
  assert.equal(JSON.parse(result.stdout).signatureValid, true);
  assert.deepEqual(await readdir(fixture.temporaryRoot), before);

  const invalid = await runNode(verifyCli, ['--unknown', 'value']);
  assert.equal(invalid.code, 2);
  assert.equal(invalid.stderr, '');
  assert.deepEqual(JSON.parse(invalid.stdout), {
    error: {
      code: 'authenticated-provenance.input-invalid',
      message: 'The authenticated-provenance input is invalid.',
    },
    version: '1',
  });
});
