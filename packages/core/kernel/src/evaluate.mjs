/** @copyright Copyright (c) 2026 LindemannRock */
import {matchesPathSelector} from './paths.mjs';
import {compareStrings, stableStringify} from './stable-json.mjs';
import {validateEvaluationInput} from './validation.mjs';

function compareCanonical(left, right) {
  return compareStrings(stableStringify(left), stableStringify(right));
}

function sortStrings(values) {
  return [...values].sort(compareStrings);
}

function matchesAny(selectors, path) {
  return selectors.some((selector) => matchesPathSelector(selector, path));
}

function addViolation(violations, code, fields) {
  violations.push({code, ...fields});
}

function evaluateEvidence(input, violations) {
  const byId = new Map(input.changeSet.evidence.map((evidence) => [evidence.id, evidence]));
  const evaluatedResultSnapshot = input.repositoryState.resultSnapshot;

  return sortStrings(input.authorization.requiredEvidence).map((id) => {
    const evidence = byId.get(id);
    if (evidence === undefined) {
      addViolation(violations, 'evidence.missing', {evidenceId: id});
      return {id, status: 'missing'};
    }

    if (evidence.result === 'fail') {
      addViolation(violations, 'evidence.failed', {evidenceId: id});
      return {id, resultSnapshot: evidence.resultSnapshot, status: 'failed'};
    }

    if (evidence.resultSnapshot !== evaluatedResultSnapshot) {
      addViolation(violations, 'evidence.stale', {
        evidenceId: id,
        evaluatedResultSnapshot,
        suppliedResultSnapshot: evidence.resultSnapshot,
      });
      return {id, resultSnapshot: evidence.resultSnapshot, status: 'stale'};
    }

    return {id, resultSnapshot: evidence.resultSnapshot, status: 'passing'};
  });
}

function evaluateClaims(input) {
  const transitionBoundsMatch =
    input.changeSet.baselineSnapshot === input.repositoryState.baselineSnapshot &&
    input.changeSet.resultSnapshot === input.repositoryState.resultSnapshot;
  const snapshotsEqual =
    input.changeSet.baselineSnapshot === input.changeSet.resultSnapshot;
  const transitionShapeConsistent = snapshotsEqual
    ? input.changeSet.changes.length === 0
    : input.changeSet.changes.length > 0;
  const changedPaths = input.changeSet.changes.map((change) => change.path);
  const evaluatedSnapshot = input.repositoryState.resultSnapshot;

  return input.claims.claims
    .map((claim) => {
      if (claim.state === 'stale') {
        return {
          evaluatedSnapshot,
          id: claim.id,
          matchedPaths: [],
          reasons: ['declared-stale'],
          sourceSnapshot: claim.snapshot,
          status: 'stale',
        };
      }

      if (claim.snapshot === input.repositoryState.resultSnapshot) {
        return {
          evaluatedSnapshot,
          id: claim.id,
          matchedPaths: [],
          reasons: ['already-current-at-result'],
          sourceSnapshot: claim.snapshot,
          status: 'current',
        };
      }

      if (claim.snapshot !== input.repositoryState.baselineSnapshot) {
        return {
          evaluatedSnapshot,
          id: claim.id,
          matchedPaths: [],
          reasons: ['snapshot-outside-transition'],
          sourceSnapshot: claim.snapshot,
          status: 'stale',
        };
      }

      if (!transitionBoundsMatch) {
        return {
          evaluatedSnapshot,
          id: claim.id,
          matchedPaths: [],
          reasons: ['change-set-endpoint-mismatch'],
          sourceSnapshot: claim.snapshot,
          status: 'indeterminate',
        };
      }

      if (!transitionShapeConsistent) {
        return {
          evaluatedSnapshot,
          id: claim.id,
          matchedPaths: [],
          reasons: ['change-set-transition-inconsistent'],
          sourceSnapshot: claim.snapshot,
          status: 'indeterminate',
        };
      }

      const matchedPaths = sortStrings(
        changedPaths.filter((path) => matchesAny(claim.pathDependencySelectors, path)),
      );
      if (matchedPaths.length > 0) {
        return {
          evaluatedSnapshot,
          id: claim.id,
          matchedPaths,
          reasons: ['path-dependency-changed'],
          sourceSnapshot: claim.snapshot,
          status: 'invalidated',
        };
      }

      return {
        evaluatedSnapshot,
        id: claim.id,
        matchedPaths: [],
        reasons: ['carried-forward'],
        sourceSnapshot: claim.snapshot,
        status: 'current',
      };
    })
    .sort((left, right) => compareStrings(left.id, right.id));
}

export function evaluate(input) {
  validateEvaluationInput(input);

  const violations = [];
  const {baselineSnapshot, resultSnapshot} = input.repositoryState;
  const baselineStatus = input.authorization.baselineSnapshot === baselineSnapshot ? 'match' : 'mismatch';
  if (baselineStatus === 'mismatch') {
    addViolation(violations, 'authorization.baseline-mismatch', {
      authorizationBaselineSnapshot: input.authorization.baselineSnapshot,
      evaluatedBaselineSnapshot: baselineSnapshot,
    });
  }

  if (input.changeSet.baselineSnapshot !== baselineSnapshot) {
    addViolation(violations, 'change-set.baseline-snapshot-mismatch', {
      evaluatedBaselineSnapshot: baselineSnapshot,
      suppliedBaselineSnapshot: input.changeSet.baselineSnapshot,
    });
  }

  if (input.changeSet.resultSnapshot !== resultSnapshot) {
    addViolation(violations, 'change-set.result-snapshot-mismatch', {
      evaluatedResultSnapshot: resultSnapshot,
      suppliedResultSnapshot: input.changeSet.resultSnapshot,
    });
  }

  if (
    input.changeSet.baselineSnapshot === input.changeSet.resultSnapshot &&
    input.changeSet.changes.length > 0
  ) {
    addViolation(violations, 'change-set.nonempty-identical-snapshots', {
      baselineSnapshot: input.changeSet.baselineSnapshot,
      changeCount: input.changeSet.changes.length,
      resultSnapshot: input.changeSet.resultSnapshot,
    });
  }

  if (
    input.changeSet.baselineSnapshot !== input.changeSet.resultSnapshot &&
    input.changeSet.changes.length === 0
  ) {
    addViolation(violations, 'change-set.empty-distinct-snapshots', {
      baselineSnapshot: input.changeSet.baselineSnapshot,
      changeCount: 0,
      resultSnapshot: input.changeSet.resultSnapshot,
    });
  }

  const changes = input.changeSet.changes
    .map((change) => ({action: change.action, path: change.path}))
    .sort((left, right) => compareStrings(left.path, right.path) || compareStrings(left.action, right.action));

  for (const change of changes) {
    if (!matchesAny(input.authorization.allowedPathSelectors, change.path)) {
      addViolation(violations, 'change.path-outside-authorization', {
        action: change.action,
        path: change.path,
      });
    }

    if (matchesAny(input.authorization.deniedPathSelectors, change.path)) {
      addViolation(violations, 'change.path-denied', {
        action: change.action,
        path: change.path,
      });
    }

    if (!input.authorization.allowedActions.includes(change.action)) {
      addViolation(violations, 'change.action-not-authorized', {
        action: change.action,
        path: change.path,
      });
    }
  }

  const evidence = evaluateEvidence(input, violations);
  violations.sort(compareCanonical);

  return {
    authorization: {
      baselineSnapshot: input.authorization.baselineSnapshot,
      baselineStatus,
      id: input.authorization.id,
    },
    changes,
    claims: evaluateClaims(input),
    decision: violations.length === 0 ? 'accept' : 'reject',
    evidence,
    transition: {baselineSnapshot, resultSnapshot},
    version: '1',
    violations,
  };
}
