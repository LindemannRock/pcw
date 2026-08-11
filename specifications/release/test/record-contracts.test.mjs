import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function text(path) {
  return readFile(join(PACKAGE_ROOT, path), 'utf8');
}

async function tsvHeaders(path) {
  const source = await text(path);
  return source.trimEnd().split('\n', 1)[0].split('\t');
}

test('package-content ledger can inventory every entry and its rule disposition', async () => {
  const headers = await tsvHeaders('templates/package-content-entry-inventory.tsv');
  for (const required of [
    'artifact_id',
    'entry_path',
    'entry_type',
    'byte_size',
    'byte_digest',
    'generated_or_authored',
    'source_input_ids',
    'matched_allow_rule',
    'matched_deny_rule',
    'disposition',
    'verification_evidence_id',
  ]) {
    assert.equal(headers.includes(required), true, required);
  }
});

test('dependency ledger exposes transitive derivation and minimum-floor proof', async () => {
  const headers = await tsvHeaders('templates/dependency-effective-floor-ledger.tsv');
  for (const required of [
    'direct_declared_floor',
    'resolved_version',
    'transitive_constraint_source',
    'transitive_constraint_path',
    'transitive_effective_floor',
    'optional_or_peer_policy',
    'platform_or_environment_floor',
    'channel_constraint',
    'security_or_governing_policy_authority',
    'computed_overall_effective_floor',
    'minimum_resolution_input',
    'minimum_floor_test_evidence',
  ]) {
    assert.equal(headers.includes(required), true, required);
  }
});

test('two-stage identity avoids self-referential artifact derivation', async () => {
  const terminology = await text('terminology.md');
  const standard = await text('standards/candidate-and-artifacts.md');
  const envelope = await text('templates/release-candidate-envelope.md');
  const artifactHeaders = await tsvHeaders('templates/build-artifact-package-content-inventory.tsv');
  const supportHeaders = await tsvHeaders('templates/support-compatibility-matrix.tsv');
  const scenarioHeaders = await tsvHeaders('templates/lifecycle-scenario-matrix.tsv');

  assert.match(terminology, /Candidate source identity/u);
  assert.match(terminology, /Release candidate identity/u);
  assert.match(standard, /This is not circular/u);
  assert.match(standard, /independently frozen support\/compatibility requirement-profile digest/u);
  assert.match(standard, /completed support\/compatibility and scenario matrices are downstream results/u);
  assert.equal(artifactHeaders.includes('candidate_source_identity'), true);
  assert.equal(artifactHeaders.includes('final_release_candidate_identity'), false);
  assert.equal(artifactHeaders.includes('candidate_identity'), false);
  assert.equal(supportHeaders.includes('support_requirement_profile_digest'), true);
  assert.equal(supportHeaders.includes('candidate_source_identity'), true);
  assert.equal(supportHeaders.includes('final_release_candidate_identity'), false);
  assert.equal(scenarioHeaders.includes('candidate_source_identity'), true);
  assert.equal(scenarioHeaders.includes('final_release_candidate_identity'), false);
  assert.match(envelope, /excludes the final identity field/u);
  assert.match(envelope, /No artifact, matrix, evidence, lifecycle, or publication record/u);
});

test('lifecycle record retains explicit trigger and correction artifact references', async () => {
  const lifecycle = await text('templates/lifecycle-readiness-record.md');

  assert.match(lifecycle, /`S0` to `S1` authorization record ID\/digest/u);
  assert.match(lifecycle, /`S0` to `S1` repository\/evaluation artifact ID\/digest/u);
  assert.match(lifecycle, /`S0` to `S1` complete change-set artifact ID\/digest/u);
  assert.match(lifecycle, /`S0` to `S1` provenance record ID\/digest and verification status/u);
  assert.match(lifecycle, /`S1`-bound release authorization record ID\/digest/u);
  assert.match(lifecycle, /`S1` to `S2` repository\/evaluation artifact ID\/digest/u);
  assert.match(lifecycle, /Upstream truth unchanged during `S1` to `S2` evidence/u);
});

test('publication authorization and result remain separate from immutable readiness-time state', async () => {
  const lifecycle = await text('templates/lifecycle-readiness-record.md');
  const publication = await text('templates/publication-authorization-result-record.md');
  const postPublication = await text('templates/post-publication-verification-incident-record.md');

  assert.match(lifecycle, /publication-authorized-at-readiness: false/u);
  assert.match(lifecycle, /These historical values are immutable/u);
  assert.doesNotMatch(lifecycle, /Later separate publication authorization\/result record reference/u);
  assert.doesNotMatch(lifecycle, /Later separate post-publication record reference/u);
  assert.match(lifecycle, /records reference this readiness record one-way/u);
  assert.match(publication, /## Immutable authorization/u);
  assert.match(publication, /Readiness record ID\/digest/u);
  assert.match(publication, /Final release candidate identity/u);
  assert.match(publication, /This record does not modify the historical readiness decision/u);
  assert.match(postPublication, /Readiness record ID\/digest/u);
  assert.match(postPublication, /Final release candidate identity/u);
  assert.match(postPublication, /Publication authority reference/u);
  assert.match(postPublication, /Publication evidence reference/u);
});

test('safe evidence contract distinguishes failed checks from broken runners', async () => {
  const evidence = await text('standards/evidence-and-safety.md');

  assert.match(evidence, /externally supplied, finite, immutable, and hash-pinned/u);
  assert.match(evidence, /No implicit shell is permitted/u);
  assert.match(evidence, /closed stdin, timeout, combined-output limit/u);
  assert.match(evidence, /creates a failed evidence record/u);
  assert.match(evidence, /is broken and creates no check evidence record/u);
  assert.match(evidence, /success, ordinary failure, infrastructure failure, timeout, and interruption/u);
});
