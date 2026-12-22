/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ContractValidationError,
  evaluate,
  matchesPathPattern,
  matchesPathSelector,
  stableStringify,
} from '../src/index.mjs';

const BASELINE = 'git:abc123';
const RESULT = 'git:def456';

function glob(value) {
  return {kind: 'glob', value};
}

function path(value) {
  return {kind: 'path', value};
}

function validInput() {
  return {
    repositoryState: {
      version: '1',
      baselineSnapshot: BASELINE,
      resultSnapshot: RESULT,
    },
    authorization: {
      version: '1',
      id: 'auth:audit-fix:PARSER-001',
      baselineSnapshot: BASELINE,
      allowedPathSelectors: [
        glob('packages/example-plugin/src/**'),
        glob('packages/example-plugin/test/**'),
      ],
      deniedPathSelectors: [glob('packages/example-plugin/src/migrations/**')],
      allowedActions: ['add', 'modify'],
      requiredEvidence: ['quality-gate', 'regression-tests'],
    },
    changeSet: {
      version: '1',
      baselineSnapshot: BASELINE,
      resultSnapshot: RESULT,
      changes: [
        {path: 'packages/example-plugin/src/services/Parser.mjs', action: 'modify'},
        {path: 'packages/example-plugin/test/parser.test.mjs', action: 'add'},
      ],
      evidence: [
        {id: 'quality-gate', result: 'pass', resultSnapshot: RESULT},
        {id: 'regression-tests', result: 'pass', resultSnapshot: RESULT},
      ],
    },
    claims: {
      version: '1',
      claims: [],
    },
  };
}

function addClaim(input, overrides = {}) {
  input.claims.claims.push({
    id: 'audit-area-parser-closed',
    state: 'current',
    snapshot: BASELINE,
    pathDependencySelectors: [glob('packages/example-plugin/src/services/**')],
    ...overrides,
  });
}

function violationCodes(input) {
  return evaluate(input).violations.map((violation) => violation.code);
}

test('accepts a valid authorized repository transition with result-bound passing evidence', () => {
  const result = evaluate(validInput());

  assert.equal(result.decision, 'accept');
  assert.deepEqual(result.transition, {
    baselineSnapshot: BASELINE,
    resultSnapshot: RESULT,
  });
  assert.deepEqual(result.authorization, {
    baselineSnapshot: BASELINE,
    baselineStatus: 'match',
    id: 'auth:audit-fix:PARSER-001',
  });
  assert.deepEqual(result.evidence, [
    {id: 'quality-gate', resultSnapshot: RESULT, status: 'passing'},
    {id: 'regression-tests', resultSnapshot: RESULT, status: 'passing'},
  ]);
  assert.deepEqual(result.violations, []);
  assert.equal(Object.hasOwn(result, 'snapshot'), false);
});

test('supports literal, single-segment, single-character, and recursive path patterns', () => {
  assert.equal(matchesPathPattern('packages/*/src/**', 'packages/example/src/Service.mjs'), true);
  assert.equal(matchesPathPattern('packages/example/test/file?.mjs', 'packages/example/test/file1.mjs'), true);
  assert.equal(matchesPathPattern('packages/**/README.md', 'packages/README.md'), true);
  assert.equal(matchesPathPattern('packages/**/README.md', 'packages/a/b/README.md'), true);
  assert.equal(matchesPathPattern('packages/*/src/**', 'packages/example/docs/index.md'), false);
});

test('matches typed exact paths literally and typed globs with the existing grammar', () => {
  assert.equal(matchesPathSelector(path('templates/file?.txt'), 'templates/file?.txt'), true);
  assert.equal(matchesPathSelector(path('templates/file?.txt'), 'templates/file1.txt'), false);
  assert.equal(matchesPathSelector(path('templates/file*.txt'), 'templates/file*.txt'), true);
  assert.equal(matchesPathSelector(path('templates/file*.txt'), 'templates/files.txt'), false);
  assert.equal(matchesPathSelector(glob('templates/file?.txt'), 'templates/file1.txt'), true);
  assert.equal(matchesPathSelector(glob('templates/file?.txt'), 'templates/file?.txt'), true);
});

test('accepts literal wildcard characters in concrete changed paths', () => {
  const input = validInput();
  input.changeSet.changes = [
    {path: 'packages/example-plugin/src/{{?table}}/*.mjs', action: 'modify'},
  ];
  input.authorization.allowedPathSelectors = [
    path('packages/example-plugin/src/{{?table}}/*.mjs'),
  ];
  input.authorization.deniedPathSelectors = [];

  const result = evaluate(input);
  assert.equal(result.decision, 'accept');
  assert.deepEqual(result.changes, [
    {action: 'modify', path: 'packages/example-plugin/src/{{?table}}/*.mjs'},
  ]);
});

test('preserves path, denied-path, and action authorization guarantees', () => {
  const cases = [
    {
      code: 'change.path-denied',
      mutate: (input) => { input.changeSet.changes[0].path = 'packages/example-plugin/src/migrations/Install.mjs'; },
    },
    {
      code: 'change.path-outside-authorization',
      mutate: (input) => { input.changeSet.changes[0].path = 'packages/another-plugin/src/Service.mjs'; },
    },
    {
      code: 'change.action-not-authorized',
      mutate: (input) => { input.changeSet.changes[0].action = 'delete'; },
    },
  ];

  for (const {code, mutate} of cases) {
    const input = validInput();
    mutate(input);
    assert.ok(violationCodes(input).includes(code));
  }
});

test('enforces exact and glob authorization selectors with denied precedence', () => {
  const exact = validInput();
  exact.authorization.allowedPathSelectors = [
    path('packages/example-plugin/src/services/Parser.mjs'),
    glob('packages/example-plugin/test/**'),
  ];
  assert.equal(evaluate(exact).decision, 'accept');

  const literalMismatch = validInput();
  literalMismatch.authorization.allowedPathSelectors = [
    path('packages/example-plugin/src/services/*.mjs'),
    glob('packages/example-plugin/test/**'),
  ];
  assert.ok(violationCodes(literalMismatch).includes('change.path-outside-authorization'));

  const deniedByExact = validInput();
  deniedByExact.authorization.deniedPathSelectors = [
    path('packages/example-plugin/src/services/Parser.mjs'),
  ];
  assert.ok(violationCodes(deniedByExact).includes('change.path-denied'));

  const allowedAndDenied = validInput();
  allowedAndDenied.authorization.deniedPathSelectors = [glob('packages/example-plugin/src/**')];
  assert.ok(violationCodes(allowedAndDenied).includes('change.path-denied'));
});

test('rejects an authorization bound to a different repository baseline explicitly', () => {
  const input = validInput();
  input.authorization.baselineSnapshot = 'git:older';
  const result = evaluate(input);

  assert.equal(result.authorization.baselineStatus, 'mismatch');
  assert.ok(result.violations.some((violation) =>
    violation.code === 'authorization.baseline-mismatch' &&
    violation.authorizationBaselineSnapshot === 'git:older' &&
    violation.evaluatedBaselineSnapshot === BASELINE));
});

test('rejects a change set baseline mismatch independently', () => {
  const input = validInput();
  input.changeSet.baselineSnapshot = 'git:other-baseline';
  const result = evaluate(input);

  assert.deepEqual(violationCodes(input), ['change-set.baseline-snapshot-mismatch']);
  assert.deepEqual(result.violations[0], {
    code: 'change-set.baseline-snapshot-mismatch',
    evaluatedBaselineSnapshot: BASELINE,
    suppliedBaselineSnapshot: 'git:other-baseline',
  });
});

test('rejects a change set result mismatch independently', () => {
  const input = validInput();
  input.changeSet.resultSnapshot = 'git:other-result';
  const result = evaluate(input);

  assert.deepEqual(violationCodes(input), ['change-set.result-snapshot-mismatch']);
  assert.deepEqual(result.violations[0], {
    code: 'change-set.result-snapshot-mismatch',
    evaluatedResultSnapshot: RESULT,
    suppliedResultSnapshot: 'git:other-result',
  });
});

test('reports transition-shape and endpoint violations independently', () => {
  const input = validInput();
  input.changeSet.resultSnapshot = BASELINE;
  addClaim(input);

  const result = evaluate(input);
  assert.equal(result.decision, 'reject');
  assert.deepEqual(result.violations, [
    {
      baselineSnapshot: BASELINE,
      changeCount: 2,
      code: 'change-set.nonempty-identical-snapshots',
      resultSnapshot: BASELINE,
    },
    {
      code: 'change-set.result-snapshot-mismatch',
      evaluatedResultSnapshot: RESULT,
      suppliedResultSnapshot: BASELINE,
    },
  ]);
  assert.equal(result.claims[0].status, 'indeterminate');
  assert.deepEqual(result.claims[0].reasons, ['change-set-endpoint-mismatch']);
});

test('reports missing required evidence distinctly', () => {
  const input = validInput();
  input.changeSet.evidence = input.changeSet.evidence.filter(({id}) => id !== 'quality-gate');
  const result = evaluate(input);

  assert.ok(result.violations.some((violation) => violation.code === 'evidence.missing' && violation.evidenceId === 'quality-gate'));
  assert.deepEqual(result.evidence.find(({id}) => id === 'quality-gate'), {id: 'quality-gate', status: 'missing'});
});

test('reports failed required evidence distinctly and gives failure precedence over staleness', () => {
  const input = validInput();
  input.changeSet.evidence[0].result = 'fail';
  input.changeSet.evidence[0].resultSnapshot = 'git:older';
  const result = evaluate(input);

  assert.ok(result.violations.some((violation) => violation.code === 'evidence.failed' && violation.evidenceId === 'quality-gate'));
  assert.equal(result.violations.some((violation) => violation.code === 'evidence.stale' && violation.evidenceId === 'quality-gate'), false);
  assert.deepEqual(result.evidence.find(({id}) => id === 'quality-gate'), {
    id: 'quality-gate',
    resultSnapshot: 'git:older',
    status: 'failed',
  });
});

test('reports passing evidence bound to another result snapshot as stale with explicit contexts', () => {
  const input = validInput();
  input.changeSet.evidence[0].resultSnapshot = 'git:older';
  const result = evaluate(input);

  assert.ok(result.violations.some((violation) =>
    violation.code === 'evidence.stale' &&
    violation.evidenceId === 'quality-gate' &&
    violation.suppliedResultSnapshot === 'git:older' &&
    violation.evaluatedResultSnapshot === RESULT));
  assert.deepEqual(result.evidence.find(({id}) => id === 'quality-gate'), {
    id: 'quality-gate',
    resultSnapshot: 'git:older',
    status: 'stale',
  });
});

test('invalidates a baseline claim when a bounded changed path matches its dependency', () => {
  const input = validInput();
  addClaim(input);

  assert.deepEqual(evaluate(input).claims[0], {
    evaluatedSnapshot: RESULT,
    id: 'audit-area-parser-closed',
    matchedPaths: ['packages/example-plugin/src/services/Parser.mjs'],
    reasons: ['path-dependency-changed'],
    sourceSnapshot: BASELINE,
    status: 'invalidated',
  });
});

test('invalidates a claim through an exact wildcard-containing path selector', () => {
  const input = validInput();
  input.changeSet.changes = [
    {path: 'packages/example-plugin/src/{{?table}}/*.mjs', action: 'modify'},
  ];
  input.authorization.allowedPathSelectors = [
    path('packages/example-plugin/src/{{?table}}/*.mjs'),
  ];
  input.authorization.deniedPathSelectors = [];
  addClaim(input, {
    pathDependencySelectors: [path('packages/example-plugin/src/{{?table}}/*.mjs')],
  });

  assert.deepEqual(evaluate(input).claims[0], {
    evaluatedSnapshot: RESULT,
    id: 'audit-area-parser-closed',
    matchedPaths: ['packages/example-plugin/src/{{?table}}/*.mjs'],
    reasons: ['path-dependency-changed'],
    sourceSnapshot: BASELINE,
    status: 'invalidated',
  });
});

test('carries an unaffected baseline claim forward to the result snapshot', () => {
  const input = validInput();
  addClaim(input, {
    id: 'translation-final',
    pathDependencySelectors: [glob('packages/example-plugin/translations/**')],
  });

  assert.deepEqual(evaluate(input).claims[0], {
    evaluatedSnapshot: RESULT,
    id: 'translation-final',
    matchedPaths: [],
    reasons: ['carried-forward'],
    sourceSnapshot: BASELINE,
    status: 'current',
  });
});

test('preserves a current result-snapshot claim even when a changed path matches', () => {
  const input = validInput();
  addClaim(input, {snapshot: RESULT});

  assert.deepEqual(evaluate(input).claims[0], {
    evaluatedSnapshot: RESULT,
    id: 'audit-area-parser-closed',
    matchedPaths: [],
    reasons: ['already-current-at-result'],
    sourceSnapshot: RESULT,
    status: 'current',
  });
});

test('marks a current claim anchored to neither transition endpoint stale', () => {
  const input = validInput();
  addClaim(input, {snapshot: 'git:unrelated'});

  assert.deepEqual(evaluate(input).claims[0], {
    evaluatedSnapshot: RESULT,
    id: 'audit-area-parser-closed',
    matchedPaths: [],
    reasons: ['snapshot-outside-transition'],
    sourceSnapshot: 'git:unrelated',
    status: 'stale',
  });
});

test('preserves an explicitly declared stale claim as stale', () => {
  const input = validInput();
  addClaim(input, {state: 'stale', snapshot: RESULT});

  assert.deepEqual(evaluate(input).claims[0], {
    evaluatedSnapshot: RESULT,
    id: 'audit-area-parser-closed',
    matchedPaths: [],
    reasons: ['declared-stale'],
    sourceSnapshot: RESULT,
    status: 'stale',
  });
});

test('keeps a result-anchored claim current but rejects nonempty changes between identical snapshots', () => {
  const input = validInput();
  input.repositoryState.resultSnapshot = BASELINE;
  input.changeSet.resultSnapshot = BASELINE;
  input.changeSet.evidence.forEach((evidence) => { evidence.resultSnapshot = BASELINE; });
  addClaim(input);

  const result = evaluate(input);
  assert.equal(result.decision, 'reject');
  assert.deepEqual(result.violations, [{
    baselineSnapshot: BASELINE,
    changeCount: 2,
    code: 'change-set.nonempty-identical-snapshots',
    resultSnapshot: BASELINE,
  }]);
  const claim = result.claims[0];
  assert.equal(claim.status, 'current');
  assert.deepEqual(claim.reasons, ['already-current-at-result']);
  assert.deepEqual(claim.matchedPaths, []);
});

test('makes baseline claims indeterminate when either declared change-set endpoint mismatches', () => {
  for (const endpoint of ['baselineSnapshot', 'resultSnapshot']) {
    const input = validInput();
    input.changeSet[endpoint] = `git:wrong-${endpoint}`;
    addClaim(input);
    addClaim(input, {id: 'result-claim', snapshot: RESULT});
    addClaim(input, {id: 'declared-stale-claim', state: 'stale'});
    addClaim(input, {id: 'outside-transition-claim', snapshot: 'git:unrelated'});

    const result = evaluate(input);
    assert.equal(result.decision, 'reject');
    assert.ok(result.violations.some((violation) =>
      violation.code === `change-set.${endpoint === 'baselineSnapshot' ? 'baseline' : 'result'}-snapshot-mismatch`));
    assert.deepEqual(result.claims, [
      {
        evaluatedSnapshot: RESULT,
        id: 'audit-area-parser-closed',
        matchedPaths: [],
        reasons: ['change-set-endpoint-mismatch'],
        sourceSnapshot: BASELINE,
        status: 'indeterminate',
      },
      {
        evaluatedSnapshot: RESULT,
        id: 'declared-stale-claim',
        matchedPaths: [],
        reasons: ['declared-stale'],
        sourceSnapshot: BASELINE,
        status: 'stale',
      },
      {
        evaluatedSnapshot: RESULT,
        id: 'outside-transition-claim',
        matchedPaths: [],
        reasons: ['snapshot-outside-transition'],
        sourceSnapshot: 'git:unrelated',
        status: 'stale',
      },
      {
        evaluatedSnapshot: RESULT,
        id: 'result-claim',
        matchedPaths: [],
        reasons: ['already-current-at-result'],
        sourceSnapshot: RESULT,
        status: 'current',
      },
    ]);
  }
});

test('rejects an empty change manifest between distinct snapshots and makes a baseline claim indeterminate', () => {
  const input = validInput();
  input.changeSet.changes = [];
  addClaim(input);
  addClaim(input, {id: 'result-claim', snapshot: RESULT});

  const result = evaluate(input);
  assert.equal(result.decision, 'reject');
  assert.deepEqual(result.violations, [{
    baselineSnapshot: BASELINE,
    changeCount: 0,
    code: 'change-set.empty-distinct-snapshots',
    resultSnapshot: RESULT,
  }]);
  assert.deepEqual(result.claims, [
    {
      evaluatedSnapshot: RESULT,
      id: 'audit-area-parser-closed',
      matchedPaths: [],
      reasons: ['change-set-transition-inconsistent'],
      sourceSnapshot: BASELINE,
      status: 'indeterminate',
    },
    {
      evaluatedSnapshot: RESULT,
      id: 'result-claim',
      matchedPaths: [],
      reasons: ['already-current-at-result'],
      sourceSnapshot: RESULT,
      status: 'current',
    },
  ]);
});

test('accepts a coherent no-change transition between identical snapshots', () => {
  const input = validInput();
  input.repositoryState.resultSnapshot = BASELINE;
  input.changeSet.resultSnapshot = BASELINE;
  input.changeSet.changes = [];
  input.changeSet.evidence.forEach((evidence) => { evidence.resultSnapshot = BASELINE; });
  addClaim(input);

  const result = evaluate(input);
  assert.equal(result.decision, 'accept');
  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.claims[0], {
    evaluatedSnapshot: BASELINE,
    id: 'audit-area-parser-closed',
    matchedPaths: [],
    reasons: ['already-current-at-result'],
    sourceSnapshot: BASELINE,
    status: 'current',
  });
});

test('preserves valid invalidation despite unrelated authorization or evidence violations', () => {
  const mutations = [
    (input) => { input.authorization.baselineSnapshot = 'git:wrong-authorization'; },
    (input) => { input.authorization.allowedPathSelectors = [glob('packages/example-plugin/test/**')]; },
    (input) => { input.changeSet.evidence[0].result = 'fail'; },
    (input) => { input.changeSet.evidence[0].resultSnapshot = 'git:stale-evidence'; },
  ];

  for (const mutate of mutations) {
    const input = validInput();
    mutate(input);
    addClaim(input);
    const result = evaluate(input);

    assert.equal(result.decision, 'reject');
    assert.equal(result.claims[0].status, 'invalidated');
    assert.deepEqual(result.claims[0].matchedPaths, ['packages/example-plugin/src/services/Parser.mjs']);
  }
});

test('rejects unsafe paths and unsupported or ambiguous patterns with precise field errors', () => {
  const input = validInput();
  input.changeSet.changes[0].path = '../outside.mjs';
  input.authorization.allowedPathSelectors[0].value = 'packages//**/[a-z].mjs';

  assert.throws(
    () => evaluate(input),
    (error) => {
      assert.ok(error instanceof ContractValidationError);
      assert.ok(error.issues.some((issue) => issue.code === 'path.invalid' && issue.path === 'changeSet.changes[0].path'));
      assert.ok(error.issues.some((issue) => issue.code === 'path.pattern' && issue.path === 'authorization.allowedPathSelectors[0].value'));
      return true;
    },
  );
});

test('rejects absolute concrete paths and unsupported glob constructs', () => {
  const cases = [
    {field: 'path', value: '/absolute/file.mjs'},
    {field: 'path', value: 'C:/absolute/file.mjs'},
    {field: 'pattern', value: 'packages/ab**cd/file.mjs'},
    {field: 'pattern', value: 'packages/(src|test)/**'},
  ];

  for (const testCase of cases) {
    const input = validInput();
    if (testCase.field === 'path') {
      input.changeSet.changes[0].path = testCase.value;
    } else {
      input.authorization.allowedPathSelectors[0].value = testCase.value;
    }
    assert.throws(() => evaluate(input), ContractValidationError);
  }
});

test('rejects malformed typed selectors with precise field errors', () => {
  const input = validInput();
  input.authorization.allowedPathSelectors = [
    {kind: 'path'},
    {value: 'file.txt'},
    {kind: 'regex', value: 42},
    {kind: 'glob', value: '**', extra: true},
  ];

  assert.throws(
    () => evaluate(input),
    (error) => {
      assert.ok(error instanceof ContractValidationError);
      for (const [code, issuePath] of [
        ['contract.required', 'authorization.allowedPathSelectors[0].value'],
        ['contract.required', 'authorization.allowedPathSelectors[1].kind'],
        ['contract.enum', 'authorization.allowedPathSelectors[2].kind'],
        ['contract.type', 'authorization.allowedPathSelectors[2].value'],
        ['contract.unknown', 'authorization.allowedPathSelectors[3].extra'],
      ]) {
        assert.ok(error.issues.some((issue) => issue.code === code && issue.path === issuePath));
      }
      return true;
    },
  );
});

test('rejects semantic duplicate selectors at the duplicate index while allowing equal values across kinds', () => {
  const input = validInput();
  input.authorization.allowedPathSelectors = [
    path('packages/example-plugin/src/services/Parser.mjs'),
    glob('packages/example-plugin/src/services/Parser.mjs'),
    path('packages/example-plugin/src/services/Parser.mjs'),
  ];

  assert.throws(
    () => evaluate(input),
    (error) => {
      assert.ok(error instanceof ContractValidationError);
      const duplicates = error.issues.filter((issue) => issue.code === 'contract.duplicate');
      assert.deepEqual(duplicates, [{
        code: 'contract.duplicate',
        message: 'Duplicate selector is not allowed.',
        path: 'authorization.allowedPathSelectors[2]',
      }]);
      return true;
    },
  );
});

test('rejects legacy selector field names and untyped string selector entries', () => {
  const legacy = validInput();
  legacy.authorization.allowedPaths = ['packages/example-plugin/src/**'];
  legacy.authorization.deniedPaths = [];
  delete legacy.authorization.allowedPathSelectors;
  delete legacy.authorization.deniedPathSelectors;
  addClaim(legacy);
  legacy.claims.claims[0].pathDependencies = ['packages/example-plugin/src/**'];
  delete legacy.claims.claims[0].pathDependencySelectors;

  assert.throws(
    () => evaluate(legacy),
    (error) => {
      assert.ok(error instanceof ContractValidationError);
      for (const issuePath of [
        'authorization.allowedPathSelectors',
        'authorization.deniedPathSelectors',
        'claims.claims[0].pathDependencySelectors',
      ]) {
        assert.ok(error.issues.some((issue) => issue.code === 'contract.required' && issue.path === issuePath));
      }
      for (const issuePath of [
        'authorization.allowedPaths',
        'authorization.deniedPaths',
        'claims.claims[0].pathDependencies',
      ]) {
        assert.ok(error.issues.some((issue) => issue.code === 'contract.unknown' && issue.path === issuePath));
      }
      return true;
    },
  );

  const untyped = validInput();
  untyped.authorization.allowedPathSelectors = ['packages/example-plugin/src/**'];
  addClaim(untyped, {pathDependencySelectors: ['packages/example-plugin/src/**']});
  assert.throws(
    () => evaluate(untyped),
    (error) => {
      assert.ok(error instanceof ContractValidationError);
      assert.ok(error.issues.some((issue) =>
        issue.code === 'contract.type' &&
        issue.path === 'authorization.allowedPathSelectors[0]'));
      assert.ok(error.issues.some((issue) =>
        issue.code === 'contract.type' &&
        issue.path === 'claims.claims[0].pathDependencySelectors[0]'));
      return true;
    },
  );
});

test('rejects multiple actions declared for the same changed path', () => {
  const input = validInput();
  input.changeSet.changes.push({
    path: 'packages/example-plugin/src/services/Parser.mjs',
    action: 'delete',
  });

  assert.throws(
    () => evaluate(input),
    (error) => {
      assert.ok(error instanceof ContractValidationError);
      assert.ok(error.issues.some((issue) => issue.code === 'contract.duplicate' && issue.path === 'changeSet.changes[2].path'));
      return true;
    },
  );
});

test('preserves original change indices when reporting duplicate paths after a missing field', () => {
  const input = validInput();
  delete input.changeSet.changes[0].path;
  input.changeSet.changes.push({
    path: input.changeSet.changes[1].path,
    action: 'modify',
  });

  assert.throws(
    () => evaluate(input),
    (error) => {
      assert.ok(error instanceof ContractValidationError);
      assert.ok(error.issues.some((issue) => issue.code === 'contract.required' && issue.path === 'changeSet.changes[0].path'));
      assert.ok(error.issues.some((issue) => issue.code === 'contract.duplicate' && issue.path === 'changeSet.changes[2].path'));
      return true;
    },
  );
});

test('preserves original evidence indices when reporting duplicate IDs after a missing field', () => {
  const input = validInput();
  delete input.changeSet.evidence[0].id;
  input.changeSet.evidence.push({
    id: input.changeSet.evidence[1].id,
    result: 'pass',
    resultSnapshot: RESULT,
  });

  assert.throws(
    () => evaluate(input),
    (error) => {
      assert.ok(error instanceof ContractValidationError);
      assert.ok(error.issues.some((issue) => issue.code === 'contract.required' && issue.path === 'changeSet.evidence[0].id'));
      assert.ok(error.issues.some((issue) => issue.code === 'contract.duplicate' && issue.path === 'changeSet.evidence[2].id'));
      return true;
    },
  );
});

test('preserves original claim indices when reporting duplicate IDs after a missing field', () => {
  const input = validInput();
  const claim = {
    id: 'docs-current',
    state: 'current',
    snapshot: BASELINE,
    pathDependencySelectors: [glob('packages/example-plugin/docs/**')],
  };
  input.claims.claims.push({...claim});
  delete input.claims.claims[0].id;
  input.claims.claims.push({...claim}, {...claim});

  assert.throws(
    () => evaluate(input),
    (error) => {
      assert.ok(error instanceof ContractValidationError);
      assert.ok(error.issues.some((issue) => issue.code === 'contract.required' && issue.path === 'claims.claims[0].id'));
      assert.ok(error.issues.some((issue) => issue.code === 'contract.duplicate' && issue.path === 'claims.claims[2].id'));
      return true;
    },
  );
});

test('rejects missing transition fields and old ambiguous fields as unknown', () => {
  const input = validInput();
  delete input.repositoryState.baselineSnapshot;
  delete input.repositoryState.resultSnapshot;
  input.repositoryState.snapshot = RESULT;
  delete input.authorization.baselineSnapshot;
  input.authorization.baseline = BASELINE;
  delete input.changeSet.baselineSnapshot;
  delete input.changeSet.resultSnapshot;
  input.changeSet.snapshot = RESULT;
  delete input.changeSet.evidence[0].resultSnapshot;
  input.changeSet.evidence[0].snapshot = RESULT;

  assert.throws(
    () => evaluate(input),
    (error) => {
      assert.ok(error instanceof ContractValidationError);
      for (const path of [
        'repositoryState.baselineSnapshot',
        'repositoryState.resultSnapshot',
        'authorization.baselineSnapshot',
        'changeSet.baselineSnapshot',
        'changeSet.resultSnapshot',
        'changeSet.evidence[0].resultSnapshot',
      ]) {
        assert.ok(error.issues.some((issue) => issue.code === 'contract.required' && issue.path === path));
      }
      for (const path of [
        'repositoryState.snapshot',
        'authorization.baseline',
        'changeSet.snapshot',
        'changeSet.evidence[0].snapshot',
      ]) {
        assert.ok(error.issues.some((issue) => issue.code === 'contract.unknown' && issue.path === path));
      }
      return true;
    },
  );
});

test('reports missing, unknown, and unsupported-version fields without cascading errors', () => {
  const input = validInput();
  delete input.repositoryState.resultSnapshot;
  input.authorization.version = '2';
  input.claims.unexpected = true;

  assert.throws(
    () => evaluate(input),
    (error) => {
      assert.ok(error instanceof ContractValidationError);
      assert.deepEqual(error.issues, [
        {
          code: 'contract.version',
          message: 'Unsupported contract version; expected "1".',
          path: 'authorization.version',
        },
        {
          code: 'contract.unknown',
          message: 'Unknown field is not allowed.',
          path: 'claims.unexpected',
        },
        {
          code: 'contract.required',
          message: 'Required field is missing.',
          path: 'repositoryState.resultSnapshot',
        },
      ]);
      return true;
    },
  );
});

test('produces byte-stable output for semantically identical reordered inputs', () => {
  const first = validInput();
  addClaim(first, {
    id: 'z-claim',
    pathDependencySelectors: [
      glob('packages/example-plugin/other/**'),
      path('packages/example-plugin/other/literal?.mjs'),
    ],
  });
  addClaim(first, {
    id: 'a-claim',
    pathDependencySelectors: [glob('packages/example-plugin/src/**')],
  });

  const second = structuredClone(first);
  second.authorization.allowedPathSelectors.reverse();
  second.authorization.deniedPathSelectors.reverse();
  second.authorization.allowedActions.reverse();
  second.authorization.requiredEvidence.reverse();
  second.changeSet.changes.reverse();
  second.changeSet.evidence.reverse();
  second.claims.claims.reverse();
  second.claims.claims.forEach((claim) => claim.pathDependencySelectors.reverse());

  assert.equal(stableStringify(evaluate(first)), stableStringify(evaluate(second)));
});
