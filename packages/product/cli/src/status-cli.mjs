/** @copyright Copyright (c) 2026 LindemannRock */
import {reviewDependencies} from './discover.mjs';
import {resolve} from 'node:path';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {inspectRunHandoff, OrchestratorError} from '@proof-carrying-workflows/orchestrator/inspection';
import {claimIdentityKey, evaluateExpectationSet, SuiteStoreError} from '@proof-carrying-workflows/suite-store';
import {inspectSuiteStore, readApprovedRequirements, readExpectationSet} from '@proof-carrying-workflows/suite-store/inspection';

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
  const flags = Object.create(null);
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--package') {
      const mapping = argv[++i];
      if (!mapping || mapping.startsWith('--')) throw new SuiteStoreError('status.flag-value');
      mappings.push(mapping);
      continue;
    }
    if (Object.hasOwn(flags, flag)) throw new SuiteStoreError('status.duplicate-flag');
    if (flag === '--json' || flag === '--strict') flags[flag] = true;
    else if (['--store', '--run', '--expectations', '--requirements', '--approved', '--expected', '--expected-head', '--expected-writer'].includes(flag)) {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new SuiteStoreError('status.flag-value');
      flags[flag] = value;
    } else throw new SuiteStoreError('status.unknown-flag');
  }
  const head = flags['--expected-head'];
  const writer = flags['--expected-writer'];
  if ((head && (!flags['--run'] || !/^sha256:[0-9a-f]{64}$/u.test(head))) ||
      (writer && (!head || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(writer)))) {
    throw new SuiteStoreError('status.usage');
  }
  const requirements = flags['--requirements'];
  const approved = flags['--approved'];
  const checkpoint = flags['--expected'];
  if (!flags['--store'] || (mappings.length && flags['--run']) || [flags['--run'], flags['--expectations'], requirements].filter(Boolean).length !== 1 ||
      (requirements ? !approved || !checkpoint : approved || checkpoint)) {
    throw new SuiteStoreError('status.usage');
  }
  return {storePath: resolve(flags['--store']), runId: flags['--run'], expectations: flags['--expectations'], requirements, approved, checkpoint, mappings, head, writer};
}

async function report({storePath, runId, expectations, requirements, approved, checkpoint, mappings, head, writer}) {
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
  const dependencyReview = mappings.length ? await reviewDependencies(mappings, details) : null;
  const warning = dependencyReview?.reviews.find(row => row.warnings.length);
  const nextAction = warning
    ? identity(warning) + ': HOLD. Review dependency warnings with the scope owner before relying on these results.'
    : first ? identity(first) + ': ' + claimActions[first.status]
    : 'Confirm live targets still match the recorded observations before relying on these claims.';
  return {...header, kind: 'suite', ...(requirements ? {requirementsDigest: approved} : {}), evaluation, details, ...(dependencyReview ? {dependencyReview} : {}), nextAction};
}

function identity(row) {
  return [row.targetId, row.workflowId, row.claimId].join('/');
}

export function displayPath(path) {
  return JSON.stringify(path).replace(/[\p{Cf}\p{Zl}\p{Zp}\u0080-\u009f]/gu, char =>
    '\\u{' + char.codePointAt(0).toString(16) + '}');
}

function human(result) {
  const lines = [];
  if (result.kind === 'run') {
    lines.push('History: verified. Currentness: unchecked. No live targets inspected.');
    if (result.handoff) {
      const {status, conflicts, writerChecked} = result.handoff;
      lines.push('Handoff: ' + status + (conflicts.length ? ' (' + conflicts.join(', ') + ')' : ''),
        'Writer comparison: ' + (writerChecked ? 'performed' : 'unchecked'));
    }
    for (const [key, value] of Object.entries(result.run)) lines.push(key + ': ' + (value ?? '—'));
  } else {
    const evaluation = result.evaluation;
    lines.push('Recorded claims: ' + evaluation.status + '. Live targets: unchecked.',
      'Checkpoint: ' + evaluation.checkpointDigest, 'Expectations: ' + evaluation.expectationSetId);
    if (result.requirementsDigest) lines.push('Requirements: ' + result.requirementsDigest);
    if (result.dependencyReview) {
      const {status, advisory, mappedTargets, reviews} = result.dependencyReview;
      lines.push('Dependency review: ' + status.toUpperCase() + '. ' + advisory, 'Mapped: ' + mappedTargets.join(', '));
      for (const row of reviews) {
        for (const warning of row.warnings) {
          lines.push(identity(row) + ': ' + warning.finding + ' ' + warning.file + ' / ' + warning.field +
            ' / ' + warning.name + ' -> ' + warning.matches.join(', '));
        }
        if (row.unmapped) lines.push(identity(row) + ': unmapped declarations: ' + row.unmapped);
        for (const input of row.inputs) {
          if (!input.selected) lines.push(identity(row) + ': outside subject selectors: ' + input.file);
        }
      }
    }
    for (const [index, row] of evaluation.results.entries()) {
      lines.push(identity(row) + ': ' + row.status);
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
    io.stdout.write(json ? stableStringify({ok: true, result}) : human(result));
    if (result.handoff?.status === 'hold') return 1;
    return argv.includes('--strict') && (result.evaluation?.status !== 'current' || result.dependencyReview?.status === 'hold') ? 1 : 0;
  } catch (error) {
    const safe = error instanceof SuiteStoreError || error instanceof OrchestratorError
      ? error : new SuiteStoreError('status.failed', 4);
    if (json) io.stdout.write(stableStringify({ok: false, error: {code: safe.code}}));
    else {
      io.stderr.write('pcw: ' + safe.code + '\n');
      if (safe.code === 'status.usage') io.stderr.write('Usage: pcw status --store DIR (--run ID [--expected-head DIGEST [--expected-writer ID]] | --expectations FILE | --requirements FILE --approved DIGEST --expected CHECKPOINT) [--json] [--strict]\n');
    }
    return safe.exitCode;
  }
}
