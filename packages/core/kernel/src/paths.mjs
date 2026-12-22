/** @copyright Copyright (c) 2026 LindemannRock */
const UNSUPPORTED_PATTERN_CHARACTERS = /[\[\]{}()]/u;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u;
const WINDOWS_DRIVE_PATH = /^[A-Za-z]:\//u;

function validateCommon(value, kind) {
  if (typeof value !== 'string' || value.length === 0) {
    return `${kind} must be a non-empty string.`;
  }

  if (value.startsWith('/') || WINDOWS_DRIVE_PATH.test(value)) {
    return `${kind} must be repository-relative.`;
  }

  if (value.includes('\\')) {
    return `${kind} must use POSIX separators and cannot contain backslashes.`;
  }

  if (CONTROL_CHARACTERS.test(value)) {
    return `${kind} cannot contain control characters.`;
  }

  if (value.endsWith('/')) {
    return `${kind} cannot end with a separator.`;
  }

  if (value.includes('//')) {
    return `${kind} cannot contain repeated separators.`;
  }

  const segments = value.split('/');
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    return `${kind} cannot contain "." or ".." segments.`;
  }

  return null;
}

export function getPathError(value) {
  const commonError = validateCommon(value, 'Path');
  if (commonError !== null) {
    return commonError;
  }

  return null;
}

export function getPatternError(value) {
  const commonError = validateCommon(value, 'Pattern');
  if (commonError !== null) {
    return commonError;
  }

  if (UNSUPPORTED_PATTERN_CHARACTERS.test(value)) {
    return 'Pattern contains an unsupported construct; only literal characters, "*", "?", and whole-segment "**" are supported.';
  }

  for (const segment of value.split('/')) {
    if (segment.includes('**') && segment !== '**') {
      return 'The "**" token must occupy an entire path segment.';
    }
  }

  return null;
}

function matchSegment(patternSegment, pathSegment) {
  let patternIndex = 0;
  let pathIndex = 0;
  let starIndex = -1;
  let starPathIndex = -1;

  while (pathIndex < pathSegment.length) {
    const token = patternSegment[patternIndex];
    if (token === '?' || token === pathSegment[pathIndex]) {
      patternIndex += 1;
      pathIndex += 1;
      continue;
    }

    if (token === '*') {
      starIndex = patternIndex;
      starPathIndex = pathIndex;
      patternIndex += 1;
      continue;
    }

    if (starIndex !== -1) {
      patternIndex = starIndex + 1;
      starPathIndex += 1;
      pathIndex = starPathIndex;
      continue;
    }

    return false;
  }

  while (patternSegment[patternIndex] === '*') {
    patternIndex += 1;
  }

  return patternIndex === patternSegment.length;
}

/**
 * Match an already validated repository-relative path against an already
 * validated pattern. "**" matches zero or more complete path segments.
 */
export function matchesPathPattern(pattern, path) {
  const patternSegments = pattern.split('/');
  const pathSegments = path.split('/');
  const memo = new Map();

  function match(patternIndex, pathIndex) {
    const key = `${patternIndex}:${pathIndex}`;
    if (memo.has(key)) {
      return memo.get(key);
    }

    let result;
    if (patternIndex === patternSegments.length) {
      result = pathIndex === pathSegments.length;
    } else if (patternSegments[patternIndex] === '**') {
      result =
        match(patternIndex + 1, pathIndex) ||
        (pathIndex < pathSegments.length && match(patternIndex, pathIndex + 1));
    } else {
      result =
        pathIndex < pathSegments.length &&
        matchSegment(patternSegments[patternIndex], pathSegments[pathIndex]) &&
        match(patternIndex + 1, pathIndex + 1);
    }

    memo.set(key, result);
    return result;
  }

  return match(0, 0);
}

/**
 * Match an already validated typed selector against an already validated
 * concrete repository-relative path.
 */
export function matchesPathSelector(selector, path) {
  return selector.kind === 'path'
    ? selector.value === path
    : matchesPathPattern(selector.value, path);
}
