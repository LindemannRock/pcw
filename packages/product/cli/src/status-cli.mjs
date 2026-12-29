/** @copyright Copyright (c) 2026 LindemannRock */
import {addMapping, reviewDependencies} from './discover.mjs';
import {certificateLines, dependencyLines, displayPath, candidateLabel, identity} from './format.mjs';
import {resolve} from 'node:path';
import {matchesPathSelector, stableStringify} from '@lindemannrock/pcw-kernel';
import {inspectRunHandoff, OrchestratorError} from '@lindemannrock/pcw-orchestrator/inspection';
import {claimIdentityKey, evaluateExpectationSet, SuiteStoreError} from '@lindemannrock/pcw-suite-store';
import {inspectSuiteStore, readApprovedRequirements, readExpectationSet} from '@lindemannrock/pcw-suite-store/inspection';

const header = {format: 'proof-carrying-workflows.status', version: '1', liveTargets: 'unchecked'};
const runActions = {
  'externally-authorized': 'Confirm the approved scope and assignment before beginning work.',
  'in-progress': 'Check ownership and the working tree with the declared implementer before continuing.',
  'awaiting-validation': 'Have a different reviewer check the submitted result against the approved scope.',
  'validation-rejected': 'Review the rejection with the owner before requesting a new run.',
  interrupted: 'Obtain new external authority before starting another run.',
  validated: 'Check current evidence against the required claims before relying on this result.',
};

const claimActions = {
  invalidated: 'Revalidate the affected claim against the changed dependency.',
  stale: 'Review the changed supporting run before revalidating this claim.',
  indeterminate: 'Resolve missing or ambiguous observation history before relying on this claim.',
  missing: 'Obtain the missing claim from its owning workflow.',
};

function parse(argv) {
  const mappings = [];
  const roots = new Map();
  const flags = Object.create(null);
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--package' || flag === '--live') {
      const mapping = argv[++i];
      if (!mapping || mapping.startsWith('--')) throw new SuiteStoreError('status.flag-value');
      if (flag === '--live') addMapping(roots, mapping);
      else mappings.push(mapping);
      continue;
    }
    if (Object.hasOwn(flags, flag)) throw new SuiteStoreError('status.duplicate-flag');
    if (flag === '--json' || flag === '--strict' || flag === '--details') flags[flag] = true;
    else if (['--store', '--run', '--expectations', '--requirements', '--approved', '--expected', '--expected-head', '--expected-writer'].includes(flag)) {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new SuiteStoreError('status.flag-value');
      flags[flag] = value;
    } else throw new SuiteStoreError('status.unknown-flag');
  }
  for (const mapping of mappings) {
    if (roots.size) {
      const [id] = mapping.split('=');
      if (roots.has(id) && roots.get(id) !== resolve(mapping.slice(id.length + 1))) throw new SuiteStoreError('status.mapping-conflict');
    }
  }
  if (flags['--details'] && (flags['--run'] || flags['--json'])) throw new SuiteStoreError('status.usage');
  const head = flags['--expected-head'];
  const writer = flags['--expected-writer'];
  if ((head && (!flags['--run'] || !/^sha256:[0-9a-f]{64}$/u.test(head))) ||
      (writer && (!head || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(writer)))) {
    throw new SuiteStoreError('status.usage');
  }
  const requirements = flags['--requirements'];
  const approved = flags['--approved'];
  const checkpoint = flags['--expected'];
  if (!flags['--store'] || ((mappings.length || roots.size) && flags['--run']) || [flags['--run'], flags['--expectations'], requirements].filter(Boolean).length !== 1 ||
      (requirements ? !approved || !checkpoint : approved || checkpoint)) {
    throw new SuiteStoreError('status.usage');
  }
  return {storePath: resolve(flags['--store']), runId: flags['--run'], expectations: flags['--expectations'], requirements, approved, checkpoint, mappings, roots, head, writer};
}

export async function checkLive(roots, details, state) {
  const {inspectCandidate, trackedPaths} = await import('./notebook.mjs');
  const ids = new Set();
  for (const row of details) {
    ids.add(row.targetId);
    for (const dep of row.dependencies) ids.add(dep.targetId);
  }
  if (new Set(roots.values()).size !== roots.size) throw new SuiteStoreError('status.duplicate-root');
  const checks = [];
  for (const targetId of [...new Set([...ids, ...roots.keys()])].sort()) {
    const expected = state.targetHeads.get(targetId)?.snapshot ?? null;
    const path = roots.get(targetId);
    if (!path || !expected) {
      checks.push({targetId, status: !path ? 'missing-root' : 'unobserved'});
      continue;
    }
    try {
      const {snapshot, changeCount, candidate} = await inspectCandidate(path);
      const status = changeCount ? 'dirty' : snapshot !== expected ? 'changed' : 'matched';
      if (status === 'matched') {
        const paths = await trackedPaths(path, candidate.commit);
        const files = [...paths];
        for (const row of details) {
          for (const dep of row.dependencies) {
            if (dep.targetId !== targetId) continue;
            const missing = dep.selectors.filter(selector => selector.kind === 'path'
              ? !paths.has(selector.value) : !files.some(file => matchesPathSelector(selector, file)));
            if (missing.length) dep.unmatchedSelectors = missing;
          }
        }
      }
      checks.push({targetId, expected, snapshot, changeCount, status, candidate});
    } catch (error) {
      const reason = /^adapter\.[a-z-]+$/u.test(error.code) ? {reason: error.code} : {};
      checks.push({targetId, ...reason, status: 'unreadable'});
    }
  }
  return checks;
}

const liveActions = {
  'missing-root': 'Supply the missing --live ID=DIR mapping.',
  unobserved: 'Review the target ID and record a baseline before relying on this result.',
  dirty: 'Review uncommitted changes. If Git looks clean, check line endings, checkout filters and global ignores.',
  changed: 'Review the new commit and preview a suite observation.',
  unreadable: 'Check that the supplied directory is a readable physical Git root.',
};

export async function report({storePath, runId, expectations, requirements, approved, checkpoint, mappings, roots, head, writer, skipped}) {
  if (runId) {
    const run = await inspectRunHandoff({storePath, runId});
    const result = {...header, kind: 'run', history: 'verified', currentness: 'unchecked', run, nextAction: runActions[run.state]};
    if (!head) return result;
    const conflicts = [];
    if (run.headEventDigest !== head) conflicts.push('head-mismatch');
    if (writer && run.implementer !== writer) conflicts.push('writer-mismatch');
    result.handoff = {status: conflicts.length ? 'hold' : 'matched', conflicts, writerChecked: Boolean(writer)};
    if (conflicts.length) {
      result.nextAction = 'HOLD. Reconcile the saved handoff and writer assignment with the owner before continuing.';
    }
    return result;
  }
  const required = requirements
    ? await readApprovedRequirements(resolve(requirements), approved, checkpoint)
    : await readExpectationSet(resolve(expectations));
  const state = await inspectSuiteStore({storePath});
  const evaluation = evaluateExpectationSet(required, state);
  const details = evaluation.results.map(row => {
    const claim = state.claimHeads.get(claimIdentityKey(row))?.claim;
    const dependencies = (claim?.dependencies ?? []).map(({targetId, sourceSnapshot, selectors}) => ({
      targetId, sourceSnapshot, selectors, observedSnapshot: state.targetHeads.get(targetId)?.snapshot ?? null,
    }));
    return {
      targetId: row.targetId, workflowId: row.workflowId, claimId: row.claimId,
      dependencies, basis: claim?.basis ?? null,
    };
  });
  const first = evaluation.results.find(row => row.status !== 'current');
  const dependencyReview = mappings.length ? await reviewDependencies(mappings, details, skipped) : null;
  const warning = dependencyReview?.reviews.find(row => row.warnings.length);
  const checks = roots.size ? await checkLive(roots, details, state) : null;
  const issue = checks?.find(row => row.status !== 'matched');
  const gap = details.flatMap((row, i) => evaluation.results[i].status === 'current' ? row.dependencies : [])
    .find(dep => dep.unmatchedSelectors);
  const live = checks ? {liveTargets: issue || gap ? 'hold' : 'matched', checks} : {};
  const nextAction = issue
    ? issue.targetId + ': HOLD. ' + (issue.reason ? issue.reason + '. Check Git entry types and checkout settings.' : liveActions[issue.status])
    : gap ? gap.targetId + ': HOLD. No tracked file matches ' + displayPath(gap.unmatchedSelectors[0].value) +
      '. Verify the approved scope with its owner.'
    : warning
    ? identity(warning) + ': HOLD. Review dependency warnings with the scope owner before relying on these results.'
    : first ? identity(first) + ': ' + claimActions[first.status]
    : checks ? 'Recorded claims are current and mapped snapshots match. Confirm scope and evidence before relying on them.'
    : 'Confirm live targets still match the recorded observations before relying on these claims.';
  const certificates = certificateImpact(evaluation, details, checks, dependencyReview);
  return {...header, ...live, kind: 'suite', certificates, ...(requirements ? {requirementsDigest: approved} : {}), evaluation, details, ...(dependencyReview ? {dependencyReview} : {}), nextAction};
}

// One existing claim per certificate. Keep recorded decisions separate from live uncertainty.
export function certificateImpact(evaluation, details, checks, review) {
  const live = new Map(checks?.map(row => [row.targetId, row.status]));
  const warnings = new Set(review?.reviews.filter(row => row.warnings.length).map(claimIdentityKey));
  const counts = {recheck: 0, hold: 0, unchecked: 0, matched: 0};
  const areas = evaluation.results.map((row, index) => {
    const {targetId, workflowId, claimId, status: recorded} = row;
    const targets = new Set([targetId, ...details[index].dependencies.map(dep => dep.targetId)]);
    const blockers = [...(row.blockers ?? [])];
    if (checks) {
      for (const dep of details[index].dependencies) {
        if (recorded === 'current' && dep.unmatchedSelectors) blockers.push({targetId: dep.targetId, reason: 'selector-unmatched'});
      }
      for (const id of targets) {
        const reason = live.get(id) ?? 'missing-root';
        if (reason !== 'matched') blockers.push({targetId: id, reason});
      }
    }
    if (warnings.has(claimIdentityKey(row))) blockers.push({targetId, reason: 'dependency-warning'});
    const status = recorded === 'invalidated' ? 'recheck'
      : recorded !== 'current' || blockers.length ? 'hold'
      : checks ? 'matched' : 'unchecked';
    counts[status]++;
    const change = row.invalidations[0];
    return {targetId, workflowId, claimId, status, recorded, blockers,
      ...(change && {firstChange: {targetId: change.targetId, path: change.path}})};
  });
  return {counts, areas};
}

function human(result, details) {
  const lines = [];
  if (result.kind === 'run') {
    lines.push('History: verified. Currentness: unchecked. No live targets inspected.');
    if (result.handoff) {
      const {status, conflicts, writerChecked} = result.handoff;
      lines.push('Handoff: ' + status + (conflicts.length ? ' (' + conflicts.join(', ') + ')' : ''),
        'Writer comparison: ' + (writerChecked ? 'performed' : 'unchecked'));
    }
    for (const [key, value] of Object.entries(result.run)) lines.push(key + ': ' + (value ?? '—'));
    if (result.handoff?.status !== 'hold') {
      const {runId, headEventDigest, implementer} = result.run;
      lines.push('Save for the next session (set RUNS to your run store):',
        'pcw status --store "$RUNS" --run ' + runId + ' --expected-head ' + headEventDigest +
        (implementer ? ' --expected-writer ' + implementer : ''));
    }
  } else {
    const evaluation = result.evaluation;
    lines.push(...certificateLines(result.certificates),
      'Recorded claims: ' + evaluation.status + '. Live targets: ' + result.liveTargets + '.');
    if (details) lines.push('Checkpoint: ' + evaluation.checkpointDigest, 'Expectations: ' + evaluation.expectationSetId);
    if (result.checks) {
      const checks = details || result.checks.length <= 5 ? result.checks :
        result.checks.filter(row => row.status !== 'matched' || row.candidate?.branch === null).slice(0, 5);
      for (const row of checks) lines.push('  ' + row.targetId + ': ' + row.status +
        (row.candidate ? ' · ' + candidateLabel(row.candidate) : ''));
      if (checks.length < result.checks.length) {
        lines.push((result.checks.length - checks.length) + ' more targets in --details.');
      }
    } else lines.push('Recorded history only. Add --live ID=DIR for each checkout to compare it now.');
    if (details && result.requirementsDigest) lines.push('Requirements: ' + result.requirementsDigest);
    if (result.dependencyReview) lines.push(...dependencyLines(result.dependencyReview, details));
    if (!details) lines.push('For evidence, paths and checkpoints use --details or --json.');
    for (const [index, row] of (details ? evaluation.results : []).entries()) {
      lines.push(identity(row) + ': ' + result.certificates.areas[index].status + ' (recorded: ' + row.status + ')');
      const {basis, dependencies} = result.details[index];
      if (basis) {
        lines.push('  Authority: ' + basis.authorityDigest);
        for (const ref of basis.evidence) lines.push('  Evidence: ' + ref.id + ' ' + ref.digest);
      }
      for (const dep of dependencies) {
        lines.push('  ' + dep.targetId + ': ' + dep.sourceSnapshot + ' -> ' + (dep.observedSnapshot ?? 'unknown'));
        for (const selector of dep.selectors) lines.push('    ' + selector.kind + ': ' + displayPath(selector.value));
      }
      for (const change of row.invalidations) {
        lines.push('  ' + [change.relationship, change.targetId, change.action, displayPath(change.path)].join(' '));
      }
    }
  }
  return [...lines, 'Next: ' + result.nextAction, ''].join('\n');
}

export async function runStatusCli(argv, io) {
  const json = argv.includes('--json');
  try {
    const result = await report(parse(argv));
    io.stdout.write(json ? stableStringify({ok: true, result}) : human(result, argv.includes('--details')));
    if (result.liveTargets === 'hold' || result.handoff?.status === 'hold') return 1;
    return argv.includes('--strict') && (result.evaluation?.status !== 'current' || result.dependencyReview?.status === 'hold') ? 1 : 0;
  } catch (error) {
    const safe = error instanceof SuiteStoreError || error instanceof OrchestratorError
      ? error : new SuiteStoreError('status.failed', 4);
    if (json) io.stdout.write(stableStringify({ok: false, error: {code: safe.code}}));
    else {
      io.stderr.write('pcw: ' + safe.code + '\n');
      if (safe.code.startsWith('status.')) io.stderr.write(argv.includes('--store') || argv.includes('--strict') ?
        'For stored reviews, see pcw help status advanced.\n' : 'For project options, see pcw help status.\n');
    }
    return safe.exitCode;
  }
}
