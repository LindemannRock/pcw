/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';
import {isAbsolute} from 'node:path';

import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';
import {
  digestReleaseVersionRecord,
  isExactSemanticVersion,
  validateReleaseVersionStrategySelection,
} from '@proof-carrying-workflows/release-version-resolution';

import {
  RELEASE_PLEASE_ADAPTER_ID,
  RELEASE_PLEASE_ADAPTER_VERSION,
  RELEASE_PLEASE_INPUT_FORMAT,
  RELEASE_PLEASE_INPUT_VERSION,
  RELEASE_PLEASE_TOOL_RESULT_FORMAT,
  RELEASE_PLEASE_TOOL_RESULT_VERSION,
} from './constants.mjs';
import {ReleasePleaseAdapterError} from './errors.mjs';

const DIGEST = /^sha256:[0-9a-f]{64}$/u;
const ID = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/u;

function fail(code) { throw new ReleasePleaseAdapterError(code); }
function exact(value, keys, code) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join('\0') !== [...keys].sort().join('\0')) fail(code);
}
function text(value, code) { if (typeof value !== 'string' || value.length === 0 || /[\u0000-\u001f\u007f]/u.test(value)) fail(code); }
function digest(value, code) { if (typeof value !== 'string' || !DIGEST.test(value)) fail(code); }
function id(value, code) { if (typeof value !== 'string' || !ID.test(value)) fail(code); }

function portableSelectorPattern(value, code) {
  text(value, code);
  if (isAbsolute(value) || /^[A-Za-z]:\//u.test(value) || value.includes('\\') || value.split('/').some((part) => part === '' || part === '.' || part === '..')) fail(code);
  if (/[[\]{}()!]/u.test(value)) fail(code);
}

export function normalizeRelevantWorkingTreeSelectors(value) {
  if (!Array.isArray(value)) fail('selector-policy.invalid');
  const seen = new Set();
  const normalized = value.map((selector) => {
    exact(selector, ['type', 'pattern'], 'selector-policy.selector');
    if (!['literal', 'glob'].includes(selector.type)) fail('selector-policy.type');
    portableSelectorPattern(selector.pattern, 'selector-policy.pattern');
    if (selector.type === 'literal' && /[*?]/u.test(selector.pattern)) fail('selector-policy.literal-pattern');
    if (selector.type === 'glob') {
      if (!/[*?]/u.test(selector.pattern)) fail('selector-policy.glob-pattern');
      if (selector.pattern.split('/').some((part) => part.includes('**') && part !== '**')) fail('selector-policy.glob-double-star');
    }
    const key = `${selector.type}\0${selector.pattern}`;
    if (seen.has(key)) fail('selector-policy.duplicate');
    seen.add(key);
    return {type: selector.type, pattern: selector.pattern};
  }).sort((left, right) => left.type.localeCompare(right.type, 'en') || left.pattern.localeCompare(right.pattern, 'en'));
  return canonicalize(normalized);
}

export function sha256(value) { return `sha256:${createHash('sha256').update(value).digest('hex')}`; }

export function validateReleasePleaseSelection(value) {
  const selection = validateReleaseVersionStrategySelection(value);
  if (selection.strategyId !== RELEASE_PLEASE_ADAPTER_ID || selection.adapter.id !== RELEASE_PLEASE_ADAPTER_ID || selection.adapter.version !== RELEASE_PLEASE_ADAPTER_VERSION) fail('selection.adapter-mismatch');
  return selection;
}

export function validateReleasePleaseInput(value) {
  exact(value, ['format', 'version', 'selectionDigest', 'expectedTool', 'currentVersion', 'releaseBoundary', 'candidateSnapshot', 'commits', 'commitRangeDigest', 'configuration', 'manifest', 'component', 'versioningBehaviorDigest', 'releaseAs', 'gitWorkingTreeObservationDigest', 'relevantWorkingTreeSelectors', 'relevantWorkingTreeSelectorDigest', 'relevantUncommittedPaths', 'inputDigest'], 'input.invalid');
  if (value.format !== RELEASE_PLEASE_INPUT_FORMAT || value.version !== RELEASE_PLEASE_INPUT_VERSION) fail('input.version');
  for (const field of ['selectionDigest', 'commitRangeDigest', 'versioningBehaviorDigest', 'gitWorkingTreeObservationDigest', 'relevantWorkingTreeSelectorDigest', 'inputDigest']) digest(value[field], `input.${field}`);
  exact(value.expectedTool, ['name', 'version', 'executableDigest'], 'input.expected-tool');
  if (value.expectedTool.name !== 'release-please') fail('input.expected-tool-name');
  text(value.expectedTool.version, 'input.expected-tool-version');
  digest(value.expectedTool.executableDigest, 'input.expected-tool-digest');
  if (!isExactSemanticVersion(value.currentVersion)) fail('input.current-version');
  exact(value.releaseBoundary, ['revision', 'snapshot'], 'input.boundary');
  exact(value.candidateSnapshot, ['revision', 'tree', 'workingStateDigest'], 'input.candidate');
  for (const field of Object.values(value.releaseBoundary)) text(field, 'input.boundary-value');
  text(value.candidateSnapshot.revision, 'input.candidate-revision');
  text(value.candidateSnapshot.tree, 'input.candidate-tree');
  digest(value.candidateSnapshot.workingStateDigest, 'input.working-state');
  if (!Array.isArray(value.commits)) fail('input.commits');
  for (const commit of value.commits) {
    exact(commit, ['id', 'parentIds', 'message', 'messageDigest'], 'input.commit');
    text(commit.id, 'input.commit-id');
    if (!Array.isArray(commit.parentIds)) fail('input.commit-parents');
    commit.parentIds.forEach((parent) => text(parent, 'input.commit-parent'));
    if (typeof commit.message !== 'string' || commit.message.includes('\0')) fail('input.commit-message');
    digest(commit.messageDigest, 'input.commit-message-digest');
    if (sha256(commit.message) !== commit.messageDigest) fail('input.commit-message-binding');
  }
  const sanitizedCommits = value.commits.map(({id: commitId, parentIds, messageDigest}) => ({id: commitId, parentIds, messageDigest}));
  if (digestReleaseVersionRecord(sanitizedCommits) !== value.commitRangeDigest) fail('input.commit-range-binding');
  exact(value.configuration, ['path', 'size', 'digest'], 'input.configuration');
  text(value.configuration.path, 'input.configuration-path');
  if (!Number.isSafeInteger(value.configuration.size) || value.configuration.size < 0) fail('input.configuration-size');
  digest(value.configuration.digest, 'input.configuration-digest');
  exact(value.manifest, ['path', 'size', 'digest', 'boundarySize', 'boundaryDigest'], 'input.manifest');
  text(value.manifest.path, 'input.manifest-path');
  for (const field of ['size', 'boundarySize']) if (!Number.isSafeInteger(value.manifest[field]) || value.manifest[field] < 0) fail('input.manifest-size');
  for (const field of ['digest', 'boundaryDigest']) digest(value.manifest[field], 'input.manifest-digest');
  text(value.component, 'input.component');
  if (value.releaseAs !== null && !isExactSemanticVersion(value.releaseAs)) fail('input.release-as');
  const selectors = normalizeRelevantWorkingTreeSelectors(value.relevantWorkingTreeSelectors);
  if (stableStringify(selectors) !== stableStringify(value.relevantWorkingTreeSelectors)) fail('input.selector-order');
  if (digestReleaseVersionRecord(selectors) !== value.relevantWorkingTreeSelectorDigest) fail('input.selector-binding');
  if (!Array.isArray(value.relevantUncommittedPaths)) fail('input.uncommitted');
  value.relevantUncommittedPaths.forEach((path) => text(path, 'input.uncommitted-path'));
  const preimage = {...value};
  delete preimage.inputDigest;
  if (digestReleaseVersionRecord(preimage) !== value.inputDigest) fail('input.digest-mismatch');
  return canonicalize({...value, relevantWorkingTreeSelectors: selectors});
}

export function validateReleasePleaseToolResult(value, expectedInputDigest, expectedTool = null) {
  exact(value, ['format', 'version', 'tool', 'inputDigest', 'result', 'evidenceDigest'], 'tool-result.invalid');
  if (value.format !== RELEASE_PLEASE_TOOL_RESULT_FORMAT || value.version !== RELEASE_PLEASE_TOOL_RESULT_VERSION) fail('tool-result.version');
  exact(value.tool, ['name', 'version', 'executableDigest'], 'tool-result.tool');
  if (value.tool.name !== 'release-please') fail('tool-result.tool-name');
  text(value.tool.version, 'tool-result.tool-version');
  digest(value.tool.executableDigest, 'tool-result.tool-digest');
  if (expectedTool !== null && stableStringify(value.tool) !== stableStringify(expectedTool)) fail('tool-result.tool-mismatch');
  digest(value.inputDigest, 'tool-result.input-digest');
  if (value.inputDigest !== expectedInputDigest) fail('tool-result.input-mismatch');
  exact(value.result, ['authority', 'version', 'releaseType', 'commitClassifications', 'breakingChangeInputs', 'generatedCandidateEvidence'], 'tool-result.result');
  if (!['projected', 'authoritative'].includes(value.result.authority)) fail('tool-result.authority');
  if (!isExactSemanticVersion(value.result.version)) fail('tool-result.version-value');
  text(value.result.releaseType, 'tool-result.release-type');
  if (!Array.isArray(value.result.commitClassifications) || !Array.isArray(value.result.breakingChangeInputs)) fail('tool-result.classifications');
  for (const classification of value.result.commitClassifications) {
    exact(classification, ['commitId', 'releaseType'], 'tool-result.classification');
    text(classification.commitId, 'tool-result.classification-commit');
    text(classification.releaseType, 'tool-result.classification-type');
  }
  value.result.breakingChangeInputs.forEach((commitId) => text(commitId, 'tool-result.breaking-input'));
  if (value.result.authority === 'authoritative') {
    exact(value.result.generatedCandidateEvidence, ['version', 'candidateSnapshot', 'digest'], 'tool-result.authoritative-evidence');
    if (value.result.generatedCandidateEvidence.version !== value.result.version) fail('tool-result.authoritative-version');
    text(value.result.generatedCandidateEvidence.candidateSnapshot, 'tool-result.authoritative-snapshot');
    digest(value.result.generatedCandidateEvidence.digest, 'tool-result.authoritative-digest');
  } else if (value.result.generatedCandidateEvidence !== null) fail('tool-result.projected-evidence');
  digest(value.evidenceDigest, 'tool-result.evidence-digest');
  return canonicalize(value);
}

export function releasePleaseToolResultDigest(value, expectedInputDigest, expectedTool = null) {
  return digestReleaseVersionRecord(validateReleasePleaseToolResult(value, expectedInputDigest, expectedTool));
}

export function assertNoRawCommitMessages(value) {
  const encoded = stableStringify(value);
  if (encoded.includes('commitClassifications') && value?.candidate?.commitRange?.commits?.some(({message}) => typeof message === 'string')) fail('record.raw-message');
}
