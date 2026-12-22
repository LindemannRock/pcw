/** @copyright Copyright (c) 2026 LindemannRock */
import {canonicalize} from '@proof-carrying-workflows/kernel';
import {
  digestReleaseVersionRecord,
  isExactSemanticVersion,
  validateReleaseVersionResolution,
} from '@proof-carrying-workflows/release-version-resolution';

import {
  CRAFT_RELEASE_VERSION_CONTRACT_VERSION,
  CRAFT_SINCE_CURRENTNESS_FORMAT,
  CRAFT_SINCE_EVALUATION_FORMAT,
  computeCraftReleaseVersionPolicyDigest,
  validateCraftReleaseVersionPolicy,
  validateCraftSinceEvaluation,
} from './contracts.mjs';
import {CraftSinceError} from './errors.mjs';

function fail(code) { throw new CraftSinceError(code); }
function matchGlob(pattern, path) {
  let expression = '';
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];
    if (character === '*' && pattern[index + 1] === '*') {
      if (pattern[index + 2] === '/') { expression += '(?:[^/]+/)*'; index += 2; }
      else { expression += '.*'; index += 1; }
    } else if (character === '*') expression += '[^/]*';
    else if (character === '?') expression += '[^/]';
    else expression += character.replace(/[.+^${}()|[\]\\]/gu, '\\$&');
  }
  return new RegExp(`^${expression}$`, 'u').test(path);
}
function matches(selectors, path) { return selectors.some((selector) => selector.type === 'literal' ? selector.pattern === path : matchGlob(selector.pattern, path)); }
function normalizeFiles(files) {
  if (!Array.isArray(files)) fail('files.invalid');
  const paths = new Set();
  return files.map((file) => {
    if (file === null || typeof file !== 'object' || Array.isArray(file) || Object.keys(file).sort().join('\0') !== ['content', 'path'].sort().join('\0')) fail('file.invalid');
    if (typeof file.path !== 'string' || file.path.startsWith('/') || file.path.includes('\\') || file.path.split('/').some((part) => part === '' || part === '.' || part === '..') || typeof file.content !== 'string' || file.content.includes('\0')) fail('file.invalid');
    if (paths.has(file.path)) fail('file.duplicate');
    paths.add(file.path);
    return file;
  }).sort((a, b) => a.path.localeCompare(b.path, 'en'));
}
function annotation(doc, syntax) {
  if (doc === null) return {state: 'missing', version: null};
  if (syntax === 'phpdoc-since-tag-v1' && /@inheritdoc|\{@inheritdoc\}/iu.test(doc)) return {state: 'inherited', version: null};
  if (syntax === 'markdown-since-label-v1') {
    const values = [];
    let malformed = false;
    for (const line of doc.split(/\r?\n/u).map((value) => value.trim())) {
      if (!/^(?:Since:|@since)/iu.test(line)) continue;
      const match = /^(?:Since:\s+([^\s]+)|@since\s+([^\s]+)|@since\(([^()\s]+)\))\s*$/iu.exec(line);
      if (match === null) malformed = true;
      else values.push(match[1] ?? match[2] ?? match[3]);
    }
    if (malformed || values.length > 1 || (values.length === 1 && !isExactSemanticVersion(values[0]))) return {state: 'malformed', version: values.join(',') || null};
    if (values.length === 0) return {state: 'missing', version: null};
    return {state: 'present', version: values[0]};
  }
  const values = [...doc.matchAll(/@since\s+([^\s*]+)/gu)].map((match) => match[1]);
  if (values.length === 0) return {state: 'missing', version: null};
  if (values.length !== 1 || !isExactSemanticVersion(values[0])) return {state: 'malformed', version: values.join(',') || null};
  return {state: 'present', version: values[0]};
}

function unsupported(file, line, kind) {
  return {apiId: `unsupported:${kind}:${file.path}:${line}`, kind, path: file.path, containerId: null, annotation: {state: 'unsupported', version: null}};
}

function phpApis(file) {
  const apis = [];
  const unsupportedDeclarations = [];
  const lines = file.content.split(/\r?\n/u);
  let pending = null;
  let collecting = false;
  let container = null;
  let namespace = '';
  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();
    if (trimmed.startsWith('/**')) { collecting = true; pending = trimmed; if (trimmed.includes('*/')) collecting = false; continue; }
    if (collecting) { pending += `\n${trimmed}`; if (trimmed.includes('*/')) collecting = false; continue; }
    if (trimmed === '' || trimmed.startsWith('#[')) continue;
    let match = /^namespace\s+([A-Za-z_][A-Za-z0-9_]*(?:\\[A-Za-z_][A-Za-z0-9_]*)*)\s*;\s*$/u.exec(trimmed);
    if (match !== null) {
      namespace = match[1];
      container = null;
      pending = null;
      continue;
    }
    if (/^namespace\b/u.test(trimmed)) {
      unsupportedDeclarations.push(unsupported(file, index + 1, 'unsupported-php-declaration'));
      namespace = '';
      container = null;
      pending = null;
      continue;
    }
    match = /^(?:(?:abstract|final|readonly)\s+)*(class|interface|trait|enum)\s+([A-Za-z_][A-Za-z0-9_]*)\b[^;{]*\{/u.exec(trimmed);
    if (match !== null) {
      const qualifiedName = namespace === '' ? match[2] : `${namespace}\\${match[2]}`;
      container = `php-${match[1]}:${qualifiedName}`;
      apis.push({apiId: container, kind: `php-${match[1]}`, path: file.path, containerId: null, annotation: annotation(pending, 'phpdoc-since-tag-v1')});
      pending = null;
      continue;
    }
    if (/^(?:(?:abstract|final|readonly)\s+)*(?:class|interface|trait|enum)\b/u.test(trimmed)) {
      unsupportedDeclarations.push(unsupported(file, index + 1, 'unsupported-php-declaration'));
      container = null;
      pending = null;
      continue;
    }
    match = /^(?:(?:final|abstract|static)\s+)*(?:public\s+)?(?:static\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)\s*\([^)]*\)[^{;]*(?:\{|;)/u.exec(trimmed);
    if (match !== null && container !== null) {
      apis.push({apiId: `${container}::method:${match[1]}`, kind: 'php-public-method', path: file.path, containerId: container, annotation: annotation(pending, 'phpdoc-since-tag-v1')});
      pending = null;
      continue;
    }
    match = /^public\s+(?:static\s+|readonly\s+)*(?:[?\\A-Za-z_][\\A-Za-z0-9_|&?]*\s+)?\$([A-Za-z_][A-Za-z0-9_]*)[^;]*;/u.exec(trimmed);
    if (match !== null && container !== null) {
      apis.push({apiId: `${container}::property:${match[1]}`, kind: 'php-public-property', path: file.path, containerId: container, annotation: annotation(pending, 'phpdoc-since-tag-v1')});
      pending = null;
      continue;
    }
    match = /^public\s+const\s+(?:[?\\A-Za-z_][\\A-Za-z0-9_|&?]*\s+)?([A-Za-z_][A-Za-z0-9_]*)[^;]*;/u.exec(trimmed);
    if (match !== null && container !== null) {
      apis.push({apiId: `${container}::constant:${match[1]}`, kind: 'php-public-constant', path: file.path, containerId: container, annotation: annotation(pending, 'phpdoc-since-tag-v1')});
      pending = null;
      continue;
    }
    if (container !== null && (/^(?:(?:final|abstract|static)\s+)*(?:public\s+)?(?:static\s+)?function\b/u.test(trimmed) || /^(?:public|var)\b/u.test(trimmed))) {
      unsupportedDeclarations.push(unsupported(file, index + 1, 'unsupported-php-declaration'));
    }
    pending = null;
  }
  if (collecting) unsupportedDeclarations.push(unsupported(file, lines.length, 'unsupported-php-declaration'));
  return {apis, unsupported: unsupportedDeclarations};
}
function documentApis(file) {
  const apis = [];
  const unsupportedMarkers = [];
  const lines = file.content.split(/\r?\n/u);
  const heading = /^(#{1,6})\s+(.+?)\s*$/u;
  for (let index = 0; index < lines.length; index += 1) {
    const markerLine = lines[index].trim();
    if (!markerLine.startsWith('<!-- pcw-public-api')) continue;
    const marker = /^<!-- pcw-public-api: ([A-Za-z0-9][A-Za-z0-9_.:\\-]*) -->$/u.exec(markerLine);
    let headingIndex = index + 1;
    while (headingIndex < lines.length && lines[headingIndex].trim() === '') headingIndex += 1;
    if (marker === null || headingIndex >= lines.length || !heading.test(lines[headingIndex])) {
      unsupportedMarkers.push(unsupported(file, index + 1, 'unsupported-documentation-api-marker'));
      continue;
    }
    let end = headingIndex + 1;
    while (end < lines.length && !heading.test(lines[end])) end += 1;
    apis.push({apiId: `documentation-api:${marker[1]}`, kind: 'public-documentation-api', path: file.path, containerId: null, annotation: annotation(lines.slice(headingIndex + 1, end).join('\n'), 'markdown-since-label-v1')});
  }
  return {apis, unsupported: unsupportedMarkers};
}
function inventory(policy, files) {
  const values = [];
  const unsupportedValues = [];
  for (const file of files) {
    if (matches(policy.since.php.selectors, file.path)) {
      const parsed = phpApis(file);
      values.push(...parsed.apis);
      unsupportedValues.push(...parsed.unsupported);
    }
    if (matches(policy.since.publicDocumentation.selectors, file.path)) {
      const parsed = documentApis(file);
      values.push(...parsed.apis);
      unsupportedValues.push(...parsed.unsupported);
    }
  }
  const apis = new Map();
  for (const api of values) {
    if (apis.has(api.apiId)) {
      unsupportedValues.push(unsupported(api, 0, 'unsupported-duplicate-api-identity'));
      continue;
    }
    apis.set(api.apiId, api);
  }
  return {apis, unsupported: unsupportedValues};
}
function fileSetDigest(files) { return digestReleaseVersionRecord(files.map((file) => ({path: file.path, digest: digestReleaseVersionRecord(file.content)}))); }
function dependencySet(policy, resolution, baselineFiles, candidateFiles) {
  return [
    {kind: 'applicable-since-selectors-and-syntax', digest: computeCraftReleaseVersionPolicyDigest(policy)},
    {kind: 'baseline-api-state', digest: fileSetDigest(baselineFiles)},
    {kind: 'candidate-api-state', digest: fileSetDigest(candidateFiles)},
    {kind: 'release-version-resolution', digest: digestReleaseVersionRecord(resolution)},
    {kind: 'release-version-strategy', digest: digestReleaseVersionRecord(policy.versionStrategy)},
    ...resolution.dependencies.map(({kind, digest}) => ({kind: `resolved-version-${kind}`, digest})),
  ].sort((a, b) => a.kind.localeCompare(b.kind, 'en'));
}

export function evaluateCraftSinceConsistency({policy, resolution, baselineFiles, candidateFiles}) {
  const normalizedPolicy = validateCraftReleaseVersionPolicy(policy);
  const normalizedResolution = validateReleaseVersionResolution(resolution);
  if (digestReleaseVersionRecord(normalizedPolicy.versionStrategy) !== digestReleaseVersionRecord(normalizedResolution.selection)) fail('evaluation.strategy-mismatch');
  const baseline = normalizeFiles(baselineFiles);
  const candidate = normalizeFiles(candidateFiles);
  const dependencies = dependencySet(normalizedPolicy, normalizedResolution, baseline, candidate);
  const results = {matching: [], missing: [], malformed: [], mismatching: [], unsupported: []};
  const holdReasons = [];
  let unchangedHistoricalCount = 0;
  if (normalizedResolution.status === 'resolved') {
    const priorInventory = inventory(normalizedPolicy, baseline);
    const currentInventory = inventory(normalizedPolicy, candidate);
    const prior = priorInventory.apis;
    const current = currentInventory.apis;
    results.unsupported.push(...[...priorInventory.unsupported, ...currentInventory.unsupported].map(({apiId, kind, path, annotation: value}) => ({apiId, kind, path, observedVersion: value.version})));
    const newContainers = new Set([...current.values()].filter((api) => api.containerId === null && !prior.has(api.apiId) && api.kind.startsWith('php-')).map(({apiId}) => apiId));
    for (const api of [...current.values()].sort((a, b) => a.apiId.localeCompare(b.apiId, 'en'))) {
      const old = prior.get(api.apiId);
      if (old !== undefined && old.annotation.state === api.annotation.state && old.annotation.version === api.annotation.version) { unchangedHistoricalCount += 1; continue; }
      if (old === undefined && api.containerId !== null && newContainers.has(api.containerId)) continue;
      if (api.annotation.state === 'inherited') continue;
      const item = {apiId: api.apiId, kind: api.kind, path: api.path, observedVersion: api.annotation.version};
      if (api.annotation.state === 'missing') results.missing.push(item);
      else if (api.annotation.state === 'malformed') results.malformed.push(item);
      else if (old !== undefined) results.mismatching.push(item);
      else if (api.annotation.version === normalizedResolution.resolvedVersion) results.matching.push(item);
      else results.mismatching.push(item);
    }
    if (results.missing.length > 0) holdReasons.push('missing-since-annotations');
    if (results.malformed.length > 0) holdReasons.push('malformed-since-annotations');
    if (results.mismatching.length > 0) holdReasons.push('since-version-conflict');
    if (results.unsupported.length > 0) holdReasons.push('unsupported-api-syntax');
  } else holdReasons.push('release-version-unresolved');
  return validateCraftSinceEvaluation(canonicalize({
    format: CRAFT_SINCE_EVALUATION_FORMAT,
    version: CRAFT_RELEASE_VERSION_CONTRACT_VERSION,
    policyId: normalizedPolicy.id,
    status: holdReasons.length === 0 ? 'pass' : 'hold',
    resolvedVersion: normalizedResolution.resolvedVersion,
    results,
    unchangedHistoricalCount,
    holdReasons: holdReasons.sort(),
    dependencies,
  }));
}

export function evaluateCraftSinceCurrentness(evaluation, inputs) {
  const prior = validateCraftSinceEvaluation(evaluation);
  const policy = validateCraftReleaseVersionPolicy(inputs.policy);
  const resolution = validateReleaseVersionResolution(inputs.resolution);
  const dependencies = dependencySet(policy, resolution, normalizeFiles(inputs.baselineFiles), normalizeFiles(inputs.candidateFiles));
  const previous = new Map(prior.dependencies.map(({kind, digest}) => [kind, digest]));
  const current = new Map(dependencies.map(({kind, digest}) => [kind, digest]));
  const changedDependencies = [...new Set([...previous.keys(), ...current.keys()])].filter((kind) => previous.get(kind) !== current.get(kind)).sort();
  return canonicalize({format: CRAFT_SINCE_CURRENTNESS_FORMAT, version: CRAFT_RELEASE_VERSION_CONTRACT_VERSION, status: changedDependencies.length === 0 ? 'current' : 'stale', evaluationDigest: digestReleaseVersionRecord(prior), changedDependencies});
}
