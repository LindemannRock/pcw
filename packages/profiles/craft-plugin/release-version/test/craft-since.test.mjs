/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';

import {createReleaseVersionResolution} from '@proof-carrying-workflows/release-version-resolution';

import {
  evaluateCraftSinceConsistency,
  evaluateCraftSinceCurrentness,
  observeCraftReleaseStrategySignals,
} from '../src/index.mjs';

const sha = (value) => `sha256:${createHash('sha256').update(String(value)).digest('hex')}`;
const selection = {format: 'proof-carrying-workflows.release-version-strategy-selection', version: '1', id: 'release', strategyId: 'release-please', adapter: {id: 'release-please', version: '1'}, component: '.'};
const policy = {
  format: 'proof-carrying-workflows.craft-plugin-release-version-policy', version: '1', id: 'craft-release', versionStrategy: selection,
  compatibilityPolicyDigest: sha('compatibility-policy'),
  since: {
    php: {selectors: [{type: 'glob', pattern: 'src/**/*.php'}], syntax: 'phpdoc-since-tag-v1'},
    publicDocumentation: {selectors: [{type: 'glob', pattern: 'docs/**/*.md'}], syntax: 'markdown-since-label-v1', applicability: 'explicit-api-marker-v1'},
    testSupportApplicability: 'only-when-selected',
  },
};
const candidate = {format: 'proof-carrying-workflows.release-version-candidate', version: '1', currentVersion: '5.15.0', releaseBoundary: {revision: 'base', snapshot: 'tree:base'}, candidateSnapshot: {revision: 'head', tree: 'tree:head', workingStateDigest: sha('work')}, commitRange: {count: 1, digest: sha('range'), commits: [{id: 'commit', parentIds: ['base'], messageDigest: sha('message')}]}, dependencies: [{kind: 'version-policy', digest: sha('policy')}]};
function resolution(version, override = false, additionalDependencies = []) {
  return createReleaseVersionResolution({id: override ? 'override-result' : 'projected-result', selection, candidate, status: 'resolved', authority: 'projected', resolvedVersion: version, evidence: {kind: override ? 'explicit-override' : 'official-tool-projection', digest: sha(version)}, additionalDependencies});
}
const historical = `<?php
/** @since 5.0.0 */
class Service {
    /** @since 5.0.0 */
    public function existing() {}
}
`;
function withMethod(since) {
  return historical.replace('\n}', `\n    /** @since ${since} */\n    public function added() {}\n}`);
}

test('a matching newly introduced @since passes and historical annotations remain untouched', () => {
  const result = evaluateCraftSinceConsistency({policy, resolution: resolution('5.15.1'), baselineFiles: [{path: 'src/Service.php', content: historical}], candidateFiles: [{path: 'src/Service.php', content: withMethod('5.15.1')}]});
  assert.equal(result.status, 'pass');
  assert.equal(result.results.matching.length, 1);
  assert.equal(result.unchangedHistoricalCount, 2);
});

test('5.16.0 against projected 5.15.1 is a HOLD', () => {
  const result = evaluateCraftSinceConsistency({policy, resolution: resolution('5.15.1'), baselineFiles: [{path: 'src/Service.php', content: historical}], candidateFiles: [{path: 'src/Service.php', content: withMethod('5.16.0')}]});
  assert.equal(result.status, 'hold');
  assert.deepEqual(result.holdReasons, ['since-version-conflict']);
  assert.equal(result.results.mismatching[0].observedVersion, '5.16.0');
});

test('an explicit 5.16.0 resolution makes the same annotation consistent', () => {
  const result = evaluateCraftSinceConsistency({policy, resolution: resolution('5.16.0', true), baselineFiles: [{path: 'src/Service.php', content: historical}], candidateFiles: [{path: 'src/Service.php', content: withMethod('5.16.0')}]});
  assert.equal(result.status, 'pass');
  assert.equal(result.results.matching.length, 1);
});

test('missing and malformed candidate annotations are recorded separately', () => {
  const content = historical.replace('\n}', '\n    public function missing() {}\n    /** @since next */\n    public function malformed() {}\n}');
  const result = evaluateCraftSinceConsistency({policy, resolution: resolution('5.15.1'), baselineFiles: [{path: 'src/Service.php', content: historical}], candidateFiles: [{path: 'src/Service.php', content}]});
  assert.equal(result.results.missing.length, 1);
  assert.equal(result.results.malformed.length, 1);
  assert.deepEqual(result.holdReasons, ['malformed-since-annotations', 'missing-since-annotations']);
});

test('new class members inherit the new class first-release boundary', () => {
  const content = `<?php
/** @since 5.15.1 */
final class NewApi {
    public function memberAddedWithClass() {}
}
`;
  const result = evaluateCraftSinceConsistency({policy, resolution: resolution('5.15.1'), baselineFiles: [], candidateFiles: [{path: 'src/NewApi.php', content}]});
  assert.equal(result.status, 'pass');
  assert.equal(result.results.matching.length, 1);
  assert.equal(result.results.matching[0].kind, 'php-class');
});

test('candidate edits to historical annotations HOLD instead of rewriting history', () => {
  const changed = historical.replaceAll('5.0.0', '5.15.1');
  const result = evaluateCraftSinceConsistency({policy, resolution: resolution('5.15.1'), baselineFiles: [{path: 'src/Service.php', content: historical}], candidateFiles: [{path: 'src/Service.php', content: changed}]});
  assert.equal(result.status, 'hold');
  assert.equal(result.results.mismatching.length, 2);
  assert.deepEqual(result.holdReasons, ['since-version-conflict']);
});

test('an unchanged namespaced class moved between files remains historical', () => {
  const content = '<?php\nnamespace Vendor\\Plugin;\n/** @since 5.0.0 */\nfinal class Service {}\n';
  const result = evaluateCraftSinceConsistency({policy, resolution: resolution('5.15.1'), baselineFiles: [{path: 'src/Old/Service.php', content}], candidateFiles: [{path: 'src/New/Service.php', content}]});
  assert.equal(result.status, 'pass');
  assert.equal(result.unchangedHistoricalCount, 1);
  assert.deepEqual(result.results, {matching: [], malformed: [], mismatching: [], missing: [], unsupported: []});
});

test('same short class names in different namespaces remain distinct', () => {
  const left = '<?php\nnamespace Vendor\\One;\n/** @since 5.15.1 */\nfinal class Service {}\n';
  const right = '<?php\nnamespace Vendor\\Two;\n/** @since 5.15.1 */\nfinal class Service {}\n';
  const result = evaluateCraftSinceConsistency({policy, resolution: resolution('5.15.1'), baselineFiles: [], candidateFiles: [{path: 'src/One/Service.php', content: left}, {path: 'src/Two/Service.php', content: right}]});
  assert.equal(result.status, 'pass');
  assert.equal(result.results.matching.length, 2);
  assert.deepEqual(result.results.matching.map(({apiId}) => apiId).sort(), ['php-class:Vendor\\One\\Service', 'php-class:Vendor\\Two\\Service']);
});

test('members retain stable namespace-qualified identity across a file move', () => {
  const content = '<?php\nnamespace Vendor\\Plugin;\n/** @since 5.0.0 */\nfinal class Service {\n    /** @since 5.1.0 */\n    public function execute(): void {}\n}\n';
  const result = evaluateCraftSinceConsistency({policy, resolution: resolution('5.15.1'), baselineFiles: [{path: 'src/Old/Service.php', content}], candidateFiles: [{path: 'src/New/Service.php', content}]});
  assert.equal(result.status, 'pass');
  assert.equal(result.unchangedHistoricalCount, 2);
});

test('unsupported multiline PHP declarations fail closed', () => {
  const multilineClass = '<?php\nnamespace Vendor\\Plugin;\n/** @since 5.15.1 */\nfinal class\n    Service\n{}\n';
  const multilineMember = '<?php\nnamespace Vendor\\Plugin;\n/** @since 5.15.1 */\nfinal class Other {\n    /** @since 5.15.1 */\n    public function\n        execute(): void {}\n}\n';
  const result = evaluateCraftSinceConsistency({policy, resolution: resolution('5.15.1'), baselineFiles: [], candidateFiles: [{path: 'src/Service.php', content: multilineClass}, {path: 'src/Other.php', content: multilineMember}]});
  assert.equal(result.status, 'hold');
  assert.equal(result.results.unsupported.length, 2);
  assert.deepEqual(result.holdReasons, ['unsupported-api-syntax']);
});

test('parenthesized Markdown @since is recognized and a matching version passes', () => {
  const result = evaluateCraftSinceConsistency({policy, resolution: resolution('5.15.1'), baselineFiles: [], candidateFiles: [{path: 'docs/api/reference.md', content: '<!-- pcw-public-api: reference.added -->\n## Added API\n@since(5.15.1)\n'}]});
  assert.equal(result.status, 'pass');
  assert.equal(result.results.matching[0].kind, 'public-documentation-api');
  assert.equal(result.results.matching[0].observedVersion, '5.15.1');
});

test('a conflicting parenthesized Markdown @since HOLDs', () => {
  const result = evaluateCraftSinceConsistency({policy, resolution: resolution('5.15.1'), baselineFiles: [], candidateFiles: [{path: 'docs/api/reference.md', content: '<!-- pcw-public-api: reference.added -->\n## Added API\n@since(5.16.0)\n'}]});
  assert.equal(result.status, 'hold');
  assert.deepEqual(result.holdReasons, ['since-version-conflict']);
});

test('malformed parenthesized Markdown @since forms HOLD', () => {
  for (const value of ['@since(5.15)', '@since()', '@since(5.15.1']) {
    const result = evaluateCraftSinceConsistency({policy, resolution: resolution('5.15.1'), baselineFiles: [], candidateFiles: [{path: 'docs/api/reference.md', content: `<!-- pcw-public-api: reference.added -->\n## Added API\n${value}\n`}]});
    assert.equal(result.status, 'hold');
    assert.equal(result.results.malformed.length, 1);
    assert.deepEqual(result.holdReasons, ['malformed-since-annotations']);
  }
});

test('ordinary new documentation headings do not imply public APIs', () => {
  const result = evaluateCraftSinceConsistency({policy, resolution: resolution('5.15.1'), baselineFiles: [], candidateFiles: [{path: 'docs/get-started.md', content: '# Installation\n\nInstall the package.\n'}]});
  assert.equal(result.status, 'pass');
  assert.deepEqual(result.results, {matching: [], malformed: [], mismatching: [], missing: [], unsupported: []});
});

test('duplicate documentation headings cannot overwrite or hide marked API results', () => {
  const content = '<!-- pcw-public-api: reference.first -->\n## Method\n@since(5.15.1)\n\n<!-- pcw-public-api: reference.second -->\n## Method\n@since(5.16.0)\n';
  const result = evaluateCraftSinceConsistency({policy, resolution: resolution('5.15.1'), baselineFiles: [], candidateFiles: [{path: 'docs/api/reference.md', content}]});
  assert.equal(result.results.matching.length, 1);
  assert.equal(result.results.mismatching.length, 1);
  assert.notEqual(result.results.matching[0].apiId, result.results.mismatching[0].apiId);
  assert.equal(result.status, 'hold');
});

test('test and support files apply only when adopter selectors include them', () => {
  const content = `<?php\n/** @since 5.15.1 */\nclass TestApi {}`;
  const excluded = evaluateCraftSinceConsistency({policy, resolution: resolution('5.15.1'), baselineFiles: [], candidateFiles: [{path: 'tests/TestApi.php', content}]});
  assert.equal(excluded.results.matching.length, 0);
  const includedPolicy = structuredClone(policy);
  includedPolicy.since.php.selectors.push({type: 'glob', pattern: 'tests/**/*.php'});
  const included = evaluateCraftSinceConsistency({policy: includedPolicy, resolution: resolution('5.15.1'), baselineFiles: [], candidateFiles: [{path: 'tests/TestApi.php', content}]});
  assert.equal(included.results.matching.length, 1);
});

test('annotation, selector, and resolved-version changes invalidate retained evaluations proportionally', () => {
  const inputs = {policy, resolution: resolution('5.15.1'), baselineFiles: [{path: 'src/Service.php', content: historical}], candidateFiles: [{path: 'src/Service.php', content: withMethod('5.15.1')}]};
  const result = evaluateCraftSinceConsistency(inputs);
  const current = evaluateCraftSinceCurrentness(result, inputs);
  assert.equal(current.format, 'proof-carrying-workflows.craft-since-currentness');
  assert.equal(current.version, '1');
  assert.equal(current.status, 'current');
  const changedFiles = {...inputs, candidateFiles: [{path: 'src/Service.php', content: withMethod('5.16.0')}]};
  assert.deepEqual(evaluateCraftSinceCurrentness(result, changedFiles).changedDependencies, ['candidate-api-state']);
  const changedResolution = {...inputs, resolution: resolution('5.16.0')};
  assert.deepEqual(evaluateCraftSinceCurrentness(result, changedResolution).changedDependencies, ['release-version-resolution']);
});

test('Craft currentness detects missing and additional dependency kinds', () => {
  const baseInputs = {policy, resolution: resolution('5.15.1'), baselineFiles: [{path: 'src/Service.php', content: historical}], candidateFiles: [{path: 'src/Service.php', content: withMethod('5.15.1')}]};
  const baseResult = evaluateCraftSinceConsistency(baseInputs);
  const addedResolution = resolution('5.15.1', false, [{kind: 'new-policy-input', digest: sha('new')}]);
  const added = evaluateCraftSinceCurrentness(baseResult, {...baseInputs, resolution: addedResolution});
  assert.ok(added.changedDependencies.includes('resolved-version-new-policy-input'));
  const resultWithExtra = evaluateCraftSinceConsistency({...baseInputs, resolution: addedResolution});
  const missing = evaluateCraftSinceCurrentness(resultWithExtra, baseInputs);
  assert.ok(missing.changedDependencies.includes('resolved-version-new-policy-input'));
});

test('Craft currentness treats reordered file input as semantically identical', () => {
  const files = [{path: 'src/Service.php', content: historical}, {path: 'src/Other.php', content: '<?php\nnamespace Vendor\\Plugin;\n/** @since 5.0.0 */\nfinal class Other {}\n'}];
  const inputs = {policy, resolution: resolution('5.15.1'), baselineFiles: files, candidateFiles: files};
  const result = evaluateCraftSinceConsistency(inputs);
  assert.equal(evaluateCraftSinceCurrentness(result, {...inputs, baselineFiles: [...files].reverse(), candidateFiles: [...files].reverse()}).status, 'current');
});

test('Craft evaluation rejects duplicate dependency kinds', () => {
  const inputs = {policy, resolution: resolution('5.15.1'), baselineFiles: [], candidateFiles: []};
  const result = evaluateCraftSinceConsistency(inputs);
  const invalid = structuredClone(result);
  invalid.dependencies.push({...invalid.dependencies[0]});
  assert.throws(() => evaluateCraftSinceCurrentness(invalid, inputs), {code: 'evaluation.dependency-duplicate'});
});

test('release-system discovery remains an unresolved observation for absent, likely, and conflicting signals', () => {
  const file = (path, content = null) => ({path, content, customReleaseSignal: false, digest: sha(`${path}:${content}`)});
  assert.equal(observeCraftReleaseStrategySignals([]).reason, 'no-strategy-signals');
  const likely = observeCraftReleaseStrategySignals([file('release-please-config.json', '{}')]);
  assert.deepEqual({status: likely.status, reason: likely.reason, candidates: likely.candidateStrategyIds}, {status: 'hold', reason: 'adopter-selection-required', candidates: ['release-please']});
  const conflict = observeCraftReleaseStrategySignals([file('release-please-config.json', '{}'), file('.changeset/config.json', '{}')]);
  assert.equal(conflict.reason, 'ambiguous-or-conflicting-signals');
});

test('strategy mismatch is a stable error without file contents', () => {
  const custom = structuredClone(policy);
  custom.versionStrategy.strategyId = 'manual';
  custom.versionStrategy.adapter = {id: 'owner-record', version: '1'};
  assert.throws(() => evaluateCraftSinceConsistency({policy: custom, resolution: resolution('5.15.1'), baselineFiles: [], candidateFiles: []}), (error) => error.code === 'evaluation.strategy-mismatch' && !error.message.includes('Service'));
});
