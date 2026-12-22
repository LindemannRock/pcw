/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';
import {
  createReleaseVersionStrategyDiscovery,
  digestReleaseVersionRecord,
  validateReleaseVersionStrategySelection,
} from '@proof-carrying-workflows/release-version-resolution';

import {CraftSinceError} from './errors.mjs';

export const CRAFT_RELEASE_VERSION_POLICY_FORMAT = 'proof-carrying-workflows.craft-plugin-release-version-policy';
export const CRAFT_SINCE_EVALUATION_FORMAT = 'proof-carrying-workflows.craft-since-consistency';
export const CRAFT_SINCE_CURRENTNESS_FORMAT = 'proof-carrying-workflows.craft-since-currentness';
export const CRAFT_RELEASE_VERSION_CONTRACT_VERSION = '1';

const DIGEST = /^sha256:[0-9a-f]{64}$/u;
const ID = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/u;

function fail(code) { throw new CraftSinceError(code); }
function exact(value, keys, code) { if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join('\0') !== [...keys].sort().join('\0')) fail(code); }
function text(value, code) { if (typeof value !== 'string' || value.length === 0 || /[\u0000-\u001f\u007f]/u.test(value)) fail(code); }
function id(value, code) { if (typeof value !== 'string' || !ID.test(value)) fail(code); }
function digest(value, code) { if (typeof value !== 'string' || !DIGEST.test(value)) fail(code); }
function path(value, code) {
  text(value, code);
  if (value.startsWith('/') || value.includes('\\') || value.split('/').some((part) => part === '' || part === '.' || part === '..')) fail(code);
}
function selector(value) {
  exact(value, ['type', 'pattern'], 'policy.selector');
  if (!['literal', 'glob'].includes(value.type)) fail('policy.selector-type');
  path(value.pattern, 'policy.selector-pattern');
}

export function validateCraftReleaseVersionPolicy(value) {
  exact(value, ['format', 'version', 'id', 'versionStrategy', 'compatibilityPolicyDigest', 'since'], 'policy.invalid');
  if (value.format !== CRAFT_RELEASE_VERSION_POLICY_FORMAT || value.version !== CRAFT_RELEASE_VERSION_CONTRACT_VERSION) fail('policy.version');
  id(value.id, 'policy.id');
  digest(value.compatibilityPolicyDigest, 'policy.compatibility-policy-digest');
  const versionStrategy = validateReleaseVersionStrategySelection(value.versionStrategy);
  exact(value.since, ['php', 'publicDocumentation', 'testSupportApplicability'], 'policy.since');
  exact(value.since.php, ['selectors', 'syntax'], 'policy.php');
  exact(value.since.publicDocumentation, ['selectors', 'syntax', 'applicability'], 'policy.publicDocumentation');
  for (const [kind, syntax] of [['php', 'phpdoc-since-tag-v1'], ['publicDocumentation', 'markdown-since-label-v1']]) {
    if (!Array.isArray(value.since[kind].selectors)) fail(`policy.${kind}-selectors`);
    value.since[kind].selectors.forEach(selector);
    if (value.since[kind].syntax !== syntax) fail(`policy.${kind}-syntax`);
  }
  if (value.since.publicDocumentation.applicability !== 'explicit-api-marker-v1') fail('policy.public-documentation-applicability');
  if (value.since.testSupportApplicability !== 'only-when-selected') fail('policy.test-support');
  return canonicalize({...value, versionStrategy});
}

export function computeCraftReleaseVersionPolicyDigest(value) {
  return digestReleaseVersionRecord(validateCraftReleaseVersionPolicy(value));
}

export function observeCraftReleaseStrategySignals(files) {
  if (!Array.isArray(files)) fail('discovery.files');
  const signals = [];
  for (const file of files) {
    exact(file, ['path', 'digest', 'content', 'customReleaseSignal'], 'discovery.file');
    path(file.path, 'discovery.path');
    digest(file.digest, 'discovery.digest');
    if (file.content !== null && typeof file.content !== 'string') fail('discovery.content');
    if (typeof file.customReleaseSignal !== 'boolean') fail('discovery.custom');
    const strategies = new Set();
    if (['release-please-config.json', '.release-please-manifest.json'].includes(file.path)) strategies.add('release-please');
    if (/(?:^|\/)\.changeset\/(?:config\.json|README\.md)$/u.test(file.path)) strategies.add('changesets');
    if (/(?:^|\/)(?:\.releaserc(?:\.[a-z]+)?|release\.config\.[cm]?js)$/u.test(file.path)) strategies.add('semantic-release');
    if (/^\.github\/workflows\/[^/]+\.ya?ml$/u.test(file.path) && file.content !== null) {
      if (/release-please-action|release-please/iu.test(file.content)) strategies.add('release-please');
      if (/semantic-release/iu.test(file.content)) strategies.add('semantic-release');
      if (/changesets\/action|changeset version/iu.test(file.content)) strategies.add('changesets');
      if (/workflow_dispatch/iu.test(file.content) && /release/iu.test(file.content) && strategies.size === 0) strategies.add('custom-manual');
    }
    if (file.customReleaseSignal) strategies.add('custom-manual');
    if (strategies.size > 0) signals.push({kind: 'repository-signal', path: file.path, strategyIds: [...strategies], digest: file.digest});
  }
  return createReleaseVersionStrategyDiscovery(signals);
}

export function validateCraftSinceEvaluation(value) {
  exact(value, ['format', 'version', 'policyId', 'status', 'resolvedVersion', 'results', 'unchangedHistoricalCount', 'holdReasons', 'dependencies'], 'evaluation.invalid');
  if (value.format !== CRAFT_SINCE_EVALUATION_FORMAT || value.version !== CRAFT_RELEASE_VERSION_CONTRACT_VERSION) fail('evaluation.version');
  id(value.policyId, 'evaluation.policy-id');
  if (!['pass', 'hold'].includes(value.status)) fail('evaluation.status');
  if (value.resolvedVersion !== null) text(value.resolvedVersion, 'evaluation.resolved-version');
  exact(value.results, ['matching', 'missing', 'malformed', 'mismatching', 'unsupported'], 'evaluation.results');
  for (const values of Object.values(value.results)) {
    if (!Array.isArray(values)) fail('evaluation.result-list');
    for (const item of values) {
      exact(item, ['apiId', 'kind', 'path', 'observedVersion'], 'evaluation.result');
      text(item.apiId, 'evaluation.api-id');
      id(item.kind, 'evaluation.api-kind');
      path(item.path, 'evaluation.path');
      if (item.observedVersion !== null) text(item.observedVersion, 'evaluation.observed-version');
    }
  }
  if (!Number.isSafeInteger(value.unchangedHistoricalCount) || value.unchangedHistoricalCount < 0) fail('evaluation.historical-count');
  if (!Array.isArray(value.holdReasons)) fail('evaluation.hold-reasons');
  value.holdReasons.forEach((reason) => id(reason, 'evaluation.hold-reason'));
  if (!Array.isArray(value.dependencies)) fail('evaluation.dependencies');
  const dependencyKinds = new Set();
  value.dependencies.forEach((item) => {
    exact(item, ['kind', 'digest'], 'evaluation.dependency');
    id(item.kind, 'evaluation.dependency-kind');
    digest(item.digest, 'evaluation.dependency-digest');
    if (dependencyKinds.has(item.kind)) fail('evaluation.dependency-duplicate');
    dependencyKinds.add(item.kind);
  });
  if (stableStringify([...value.dependencies].sort((left, right) => left.kind.localeCompare(right.kind, 'en'))) !== stableStringify(value.dependencies)) fail('evaluation.dependency-order');
  return canonicalize(value);
}

export function craftSinceEvaluationDigest(value) { return digestReleaseVersionRecord(validateCraftSinceEvaluation(value)); }
