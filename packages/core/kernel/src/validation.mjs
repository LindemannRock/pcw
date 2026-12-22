/** @copyright Copyright (c) 2026 LindemannRock */
import {getPathError, getPatternError} from './paths.mjs';
import {compareStrings} from './stable-json.mjs';

const CONTRACT_VERSION = '1';
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const SNAPSHOT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/u;
const ACTIONS = ['add', 'delete', 'modify'];
const CLAIM_STATES = ['current', 'stale'];
const EVIDENCE_RESULTS = ['fail', 'pass'];
const PATH_SELECTOR_KINDS = ['glob', 'path'];

export class ContractValidationError extends Error {
  constructor(issues) {
    super('The evaluation input is invalid.');
    this.name = 'ContractValidationError';
    this.issues = issues;
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function compareIssues(left, right) {
  return (
    compareStrings(left.path, right.path) ||
    compareStrings(left.code, right.code) ||
    compareStrings(left.message, right.message)
  );
}

function addIssue(issues, code, path, message) {
  issues.push({code, message, path});
}

function validatePresent(record, key, validator) {
  if (Object.hasOwn(record, key)) {
    validator(record[key]);
  }
}

function validateRecord(issues, value, path, requiredKeys) {
  if (!isRecord(value)) {
    addIssue(issues, 'contract.type', path, 'Expected an object.');
    return false;
  }

  const allowed = new Set(requiredKeys);
  for (const key of [...requiredKeys].sort()) {
    if (!Object.hasOwn(value, key)) {
      addIssue(issues, 'contract.required', `${path}.${key}`, 'Required field is missing.');
    }
  }

  for (const key of Object.keys(value).sort()) {
    if (!allowed.has(key)) {
      addIssue(issues, 'contract.unknown', `${path}.${key}`, 'Unknown field is not allowed.');
    }
  }

  return true;
}

function validateVersion(issues, value, path) {
  if (value !== CONTRACT_VERSION) {
    addIssue(
      issues,
      'contract.version',
      path,
      `Unsupported contract version; expected "${CONTRACT_VERSION}".`,
    );
  }
}

function validateString(issues, value, path, label) {
  if (typeof value !== 'string' || value.length === 0 || value.trim() !== value) {
    addIssue(issues, 'contract.string', path, `${label} must be a non-empty string without leading or trailing whitespace.`);
    return false;
  }

  return true;
}

function validateId(issues, value, path) {
  if (validateString(issues, value, path, 'ID') && !ID_PATTERN.test(value)) {
    addIssue(issues, 'contract.id', path, 'ID must use only letters, digits, period, underscore, colon, or hyphen and must start with a letter or digit.');
  }
}

function validateSnapshot(issues, value, path) {
  if (validateString(issues, value, path, 'Snapshot') && !SNAPSHOT_PATTERN.test(value)) {
    addIssue(issues, 'contract.snapshot', path, 'Snapshot must use only letters, digits, period, underscore, colon, plus, or hyphen and must start with a letter or digit.');
  }
}

function validateEnum(issues, value, path, allowed) {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    addIssue(issues, 'contract.enum', path, `Expected one of: ${allowed.map((entry) => `"${entry}"`).join(', ')}.`);
  }
}

function validateArray(issues, value, path) {
  if (!Array.isArray(value)) {
    addIssue(issues, 'contract.type', path, 'Expected an array.');
    return false;
  }

  return true;
}

function validateUniqueStrings(issues, entries) {
  const seen = new Set();
  entries.forEach(({path, value}) => {
    if (typeof value === 'string' && seen.has(value)) {
      addIssue(issues, 'contract.duplicate', path, 'Duplicate value is not allowed.');
    }
    seen.add(value);
  });
}

function validateStringArray(issues, value, path, itemValidator) {
  if (!validateArray(issues, value, path)) {
    return;
  }

  value.forEach((item, index) => itemValidator(issues, item, `${path}[${index}]`));
  validateUniqueStrings(
    issues,
    value.map((item, index) => ({path: `${path}[${index}]`, value: item})),
  );
}

function validatePathSelector(issues, value, path) {
  if (!validateRecord(issues, value, path, ['kind', 'value'])) {
    return;
  }

  validatePresent(value, 'kind', (field) => {
    validateEnum(issues, field, `${path}.kind`, PATH_SELECTOR_KINDS);
  });
  validatePresent(value, 'value', (field) => {
    if (value.kind === 'path') {
      validatePath(issues, field, `${path}.value`);
      return;
    }

    if (value.kind === 'glob') {
      validatePattern(issues, field, `${path}.value`);
      return;
    }

    if (typeof field !== 'string') {
      addIssue(issues, 'contract.type', `${path}.value`, 'Selector value must be a string.');
    }
  });
}

function validatePathSelectorArray(issues, value, path) {
  if (!validateArray(issues, value, path)) {
    return;
  }

  const seen = new Set();
  value.forEach((selector, index) => {
    const itemPath = `${path}[${index}]`;
    validatePathSelector(issues, selector, itemPath);

    if (!isRecord(selector) || typeof selector.kind !== 'string' || typeof selector.value !== 'string') {
      return;
    }

    const semanticKey = `${selector.kind}\u0000${selector.value}`;
    if (seen.has(semanticKey)) {
      addIssue(issues, 'contract.duplicate', itemPath, 'Duplicate selector is not allowed.');
    }
    seen.add(semanticKey);
  });
}

function validatePattern(issues, value, path) {
  if (typeof value !== 'string') {
    addIssue(issues, 'contract.type', path, 'Pattern must be a string.');
    return;
  }

  const error = getPatternError(value);
  if (error !== null) {
    addIssue(issues, 'path.pattern', path, error);
  }
}

function validatePath(issues, value, path) {
  if (typeof value !== 'string') {
    addIssue(issues, 'contract.type', path, 'Path must be a string.');
    return;
  }

  const error = getPathError(value);
  if (error !== null) {
    addIssue(issues, 'path.invalid', path, error);
  }
}

function validateRepositoryState(issues, value) {
  const path = 'repositoryState';
  if (!validateRecord(issues, value, path, ['version', 'baselineSnapshot', 'resultSnapshot'])) {
    return;
  }

  validatePresent(value, 'version', (field) => validateVersion(issues, field, `${path}.version`));
  validatePresent(value, 'baselineSnapshot', (field) => validateSnapshot(issues, field, `${path}.baselineSnapshot`));
  validatePresent(value, 'resultSnapshot', (field) => validateSnapshot(issues, field, `${path}.resultSnapshot`));
}

function validateAuthorization(issues, value) {
  const path = 'authorization';
  if (!validateRecord(issues, value, path, [
    'version',
    'id',
    'baselineSnapshot',
    'allowedPathSelectors',
    'deniedPathSelectors',
    'allowedActions',
    'requiredEvidence',
  ])) {
    return;
  }

  validatePresent(value, 'version', (field) => validateVersion(issues, field, `${path}.version`));
  validatePresent(value, 'id', (field) => validateId(issues, field, `${path}.id`));
  validatePresent(value, 'baselineSnapshot', (field) => validateSnapshot(issues, field, `${path}.baselineSnapshot`));
  validatePresent(value, 'allowedPathSelectors', (field) => {
    validatePathSelectorArray(issues, field, `${path}.allowedPathSelectors`);
  });
  validatePresent(value, 'deniedPathSelectors', (field) => {
    validatePathSelectorArray(issues, field, `${path}.deniedPathSelectors`);
  });
  validatePresent(value, 'allowedActions', (field) => {
    validateStringArray(
      issues,
      field,
      `${path}.allowedActions`,
      (target, item, itemPath) => validateEnum(target, item, itemPath, ACTIONS),
    );
  });
  validatePresent(value, 'requiredEvidence', (field) => {
    validateStringArray(issues, field, `${path}.requiredEvidence`, validateId);
  });
}

function validateChangeSet(issues, value) {
  const path = 'changeSet';
  if (!validateRecord(issues, value, path, ['version', 'baselineSnapshot', 'resultSnapshot', 'changes', 'evidence'])) {
    return;
  }

  validatePresent(value, 'version', (field) => validateVersion(issues, field, `${path}.version`));
  validatePresent(value, 'baselineSnapshot', (field) => validateSnapshot(issues, field, `${path}.baselineSnapshot`));
  validatePresent(value, 'resultSnapshot', (field) => validateSnapshot(issues, field, `${path}.resultSnapshot`));

  if (Object.hasOwn(value, 'changes') && validateArray(issues, value.changes, `${path}.changes`)) {
    const paths = [];
    value.changes.forEach((change, index) => {
      const itemPath = `${path}.changes[${index}]`;
      if (!validateRecord(issues, change, itemPath, ['path', 'action'])) {
        return;
      }
      validatePresent(change, 'path', (field) => {
        validatePath(issues, field, `${itemPath}.path`);
        paths.push({path: `${itemPath}.path`, value: field});
      });
      validatePresent(change, 'action', (field) => {
        validateEnum(issues, field, `${itemPath}.action`, ACTIONS);
      });
    });
    validateUniqueStrings(issues, paths);
  }

  if (Object.hasOwn(value, 'evidence') && validateArray(issues, value.evidence, `${path}.evidence`)) {
    const ids = [];
    value.evidence.forEach((evidence, index) => {
      const itemPath = `${path}.evidence[${index}]`;
      if (!validateRecord(issues, evidence, itemPath, ['id', 'result', 'resultSnapshot'])) {
        return;
      }
      validatePresent(evidence, 'id', (field) => {
        validateId(issues, field, `${itemPath}.id`);
        ids.push({path: `${itemPath}.id`, value: field});
      });
      validatePresent(evidence, 'result', (field) => {
        validateEnum(issues, field, `${itemPath}.result`, EVIDENCE_RESULTS);
      });
      validatePresent(evidence, 'resultSnapshot', (field) => {
        validateSnapshot(issues, field, `${itemPath}.resultSnapshot`);
      });
    });
    validateUniqueStrings(issues, ids);
  }
}

function validateClaims(issues, value) {
  const path = 'claims';
  if (!validateRecord(issues, value, path, ['version', 'claims'])) {
    return;
  }

  validatePresent(value, 'version', (field) => validateVersion(issues, field, `${path}.version`));
  if (!Object.hasOwn(value, 'claims') || !validateArray(issues, value.claims, `${path}.claims`)) {
    return;
  }

  const ids = [];
  value.claims.forEach((claim, index) => {
    const itemPath = `${path}.claims[${index}]`;
    if (!validateRecord(issues, claim, itemPath, ['id', 'state', 'snapshot', 'pathDependencySelectors'])) {
      return;
    }
    validatePresent(claim, 'id', (field) => {
      validateId(issues, field, `${itemPath}.id`);
      ids.push({path: `${itemPath}.id`, value: field});
    });
    validatePresent(claim, 'state', (field) => {
      validateEnum(issues, field, `${itemPath}.state`, CLAIM_STATES);
    });
    validatePresent(claim, 'snapshot', (field) => {
      validateSnapshot(issues, field, `${itemPath}.snapshot`);
    });
    validatePresent(claim, 'pathDependencySelectors', (field) => {
      validatePathSelectorArray(issues, field, `${itemPath}.pathDependencySelectors`);
    });
  });
  validateUniqueStrings(issues, ids);
}

export function validateEvaluationInput(input) {
  const issues = [];
  if (!validateRecord(issues, input, 'input', ['repositoryState', 'authorization', 'changeSet', 'claims'])) {
    throw new ContractValidationError(issues.sort(compareIssues));
  }

  validatePresent(input, 'repositoryState', (value) => validateRepositoryState(issues, value));
  validatePresent(input, 'authorization', (value) => validateAuthorization(issues, value));
  validatePresent(input, 'changeSet', (value) => validateChangeSet(issues, value));
  validatePresent(input, 'claims', (value) => validateClaims(issues, value));

  if (issues.length > 0) {
    throw new ContractValidationError(issues.sort(compareIssues));
  }

  return input;
}
