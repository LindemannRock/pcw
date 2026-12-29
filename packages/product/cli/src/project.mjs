/** @copyright Copyright (c) 2026 LindemannRock */
import {compareFiles, identity, inspectCandidate, notebook, requestText, versions} from './notebook.mjs';
import {workStatus, workLines} from './work.mjs';
import {reviewFor, reviewLabel, stepFor} from './review.mjs';
import {guidanceFor, projectConfig} from './workflow-sources.mjs';
import {configuredSuite} from './configured-suite.mjs';
import {candidateLabel, certificateLines, dependencyLines, displayPath} from './format.mjs';
import {resolve} from 'node:path';
import {stableStringify} from '@lindemannrock/pcw-kernel';
import {inspectCheckout} from '@lindemannrock/pcw-suite-store/tracking';
import {inspectSetup, InstallationError} from './installation.mjs';

function remedy(code) {
  if (code === 'installation.partial') return 'Recover the missing record from a trusted backup. Do not replace the surviving file.';
  if (code === 'installation.identity-mismatch') return 'Check the intended package version and saved installation digest before updating.';
  if (code === 'installation.package-conflict') return 'Resolve the legacy CLI conflict before continuing.';
  if (code === 'installation.package-missing') return 'Use the folder where PCW is installed, or install @lindemannrock/pcw here before running pcw init.';
  if (code.startsWith('installation.package-')) return 'Run from the project with the pinned local PCW installation.';
  if (code.startsWith('installation.archive')) return 'Check the original archive or npm cache against the lockfile.';
  return 'Check the local package, lockfile and .pcw records. Do not overwrite unverified records.';
}

export async function setupState() {
  try {
    return await inspectSetup('.');
  } catch (error) {
    const code = error instanceof InstallationError ? error.code : 'installation.failed';
    return {status: 'blocked', code, advice: remedy(code)};
  }
}

export function installationLine(setup, diagnostic = false) {
  if (setup.code === 'installation.package-missing') return 'PCW could not find a local installation here.' +
    (diagnostic ? ' (' + setup.code + ')' : '');
  if (setup.status === 'blocked') return 'Setup blocked: ' + setup.code;
  return 'PCW ' + setup.packageVersion + '  ·  ' + (setup.status === 'valid'
    ? 'Installation verified  ·  ' + setup.profileId : 'Installed, not initialized');
}

export async function projectReport(target, {diagnostics = false, includeEvidence = true} = {}) {
  const installation = await setupState();
  let checkout;
  try {
    const snapshot = await (diagnostics ? inspectCheckout : inspectCandidate)(resolve(target));
    const hint = 'If Git looks clean, check line endings, checkout filters and global ignores. PCW compares physical bytes.';
    checkout = {...snapshot, ...(snapshot.changeCount && {hint}), status: snapshot.changeCount ? 'dirty' : 'clean'};
  } catch (error) {
    checkout = {status: 'unavailable', ...(/^adapter\.[a-z-]+$/u.test(error.code) && {reason: error.code})};
  }
  const advice = checkout.reason?.startsWith('adapter.entry-') || checkout.reason?.startsWith('adapter.worktree-')
    ? 'Check unsupported Git entries and checkout settings (' + checkout.reason + '). Keep evidence on hold.'
    : null;
  const key = await identity(target).catch(() => null);
  const {notes, warning} = key ? await notebook(target) : {notes: []};
  if (diagnostics) {
    const nextAction = advice ?? installation.advice ?? warning ?? (installation.status !== 'valid'
      ? 'Confirm setup before using this project.'
      : checkout.status === 'unavailable' ? 'Choose a readable Git root with a commit.'
      : 'Use project status to inspect saved work privately.');
    return {kind: 'project', installation, checkout, claims: 'unchecked', ...(warning && {warning}), nextAction};
  }
  const local = notes.filter(note => note.target === resolve(target) && note.key === key && note.kind !== 'project');
  const requests = local.filter(note => note.kind === 'request').map(note => ({
    id: note.id, question: note.question, expected: note.expected, snapshot: note.snapshot, created: note.created,
    ...(note.previousId && {previousId: note.previousId}), ...(note.files && {files: note.files}),
    comparison: !checkout.snapshot ? 'unknown' : note.snapshot === checkout.snapshot ? 'matched' : 'changed',
  }));
  for (const request of requests) {
    const review = await reviewFor(local.find(note => note.id === request.id), installation);
    if (review) request.review = includeEvidence ? review : {
      state: review.state, ...(review.busy && {busy: true}), ...(review.outcome && {outcome: review.outcome}),
      ...(review.reason && {reason: review.reason}), ...(review.updated !== undefined && {updated: review.updated}),
    };
  }
  const savedRuns = local.filter(note => note.kind === 'run').length;
  const current = versions(requests);
  const counts = {attention: 0, pending: 0, complete: 0};
  for (const {latest, history} of current) {
    latest.step = stepFor(latest, checkout);
    latest.impact = latest.comparison === 'matched' ? 'Unchanged' :
      (await compareFiles(resolve(target), latest.snapshot, checkout.snapshot, latest.files)).label;
    if (history.length) {
      latest.priorVersions = history.length;
      const prior = history[0];
      latest.previous = {id: prior.id, state: prior.review?.state ?? 'draft',
        ...(prior.review?.outcome && {outcome: prior.review.outcome})};
      for (const old of history) old.latestId = latest.id;
    }
    const state = latest.review?.state;
    latest.group = !state ? 'pending' : latest.comparison !== 'matched' || checkout.status !== 'clean' || state === 'hold' ||
      state === 'validation-rejected' || (state === 'validated' && latest.review.outcome !== 'met')
      ? 'attention' : state === 'validated' ? 'complete' : 'pending';
    counts[latest.group]++;
  }
  const priority = prioritized(requests)[0]?.latest;
  const nextAction = installation.advice ?? warning ?? (installation.status !== 'valid'
    ? 'Run npx pcw init in an interactive terminal to set up this project.'
    : checkout.status === 'unavailable' ? advice ?? 'Use --target DIR to select a readable Git root with a commit.'
    : priority?.review?.state === 'hold' ? priority.step.guidance
    : checkout.status === 'dirty' ? 'Review uncommitted changes, including setup files, before approval.'
    : priority && priority.group !== 'complete' ? priority.step.guidance
    : savedRuns ? 'Check the saved handoff against its original checkpoint.'
    : priority ? priority.step.guidance
    : 'Check for earlier work before preparing a review request.');
  const summary = {kind: 'project', installation, checkout, claims: 'unchecked', ...(warning ? {warning} : {}), nextAction};
  // Diagnostics can be copied into support requests. Keep local review content out.
  return {...summary, requests, savedRuns, counts, ...(priority && {priorityId: priority.id})};
}

export function prioritized(requests) {
  const rank = ({latest}) => latest.review?.state === 'hold' ? -1 :
    latest.comparison !== 'matched' ? 2 : ({attention: 0, pending: 1, complete: 3})[latest.group];
  return versions(requests).sort((a, b) => rank(a) - rank(b));
}

export function progressLine({counts, warning}) {
  if (warning) return 'Saved work unavailable.';
  return 'Needs attention: ' + counts.attention + ' · Pending: ' + counts.pending + ' · Confirmed met: ' + counts.complete;
}

export async function showRequest([action, id, ...args], io) {
  if (action !== 'show' || !id || (args.length && (args.length !== 2 || args[0] !== '--target' || !args[1]))) {
    io.stderr.write('Usage: pcw request show ID [--target DIR]\n');
    return 2;
  }
  const report = await projectReport(args[1] ?? '.', {includeEvidence: false});
  const request = report.requests.find(item => item.id === id);
  if (!request) {
    io.stderr.write((report.warning ?? 'Request not found for this project. Check the folder and local notes.') + '\n');
    return 1;
  }
  io.stdout.write(describeRequest(request, report.checkout) + '\nRequested snapshot: ' + request.snapshot + '\n');
  return 0;
}

function describeRequest(request, checkout) {
  const run = request.review;
  if (!run) return requestText(request, checkout);
  return ['Check: ' + displayPath(request.question), request.expected && 'Expected: ' + displayPath(request.expected),
    request.files && 'Files in scope: ' + JSON.stringify(request.files),
    'Recorded review: ' + reviewLabel(run),
    run.reason, request.impact && request.impact !== 'Unchanged' && request.impact,
    request.comparison !== 'matched' && 'Historical only. Verify the current files separately.'].filter(Boolean).join('\n');
}

export async function projectStatus(target, includeEvidence = false) {
  const project = await projectReport(target, {includeEvidence});
  const work = await workStatus(target, project.checkout);
  if (work) project.work = work;
  let config;
  try {
    config = await projectConfig(target);
  } catch {
    const nextAction = 'Check the project’s .pcw/config.json before relying on its guidance or history.';
    return {...project, suite: {status: 'hold', reason: 'config-invalid', nextAction}, nextAction};
  }
  const suite = await configuredSuite(target, project, config);
  const guidance = await guidanceFor(target, config);
  const idle = project.installation.status === 'valid' && project.checkout.status === 'clean' &&
    !project.warning && !project.requests.length && !project.savedRuns;
  const nextAction = suite?.status === 'hold' ? suite.nextAction
    : idle && guidance?.status === 'hold' ? guidance.nextAction
    : work?.status === 'hold' ? work.nextAction
    : work && !project.warning && project.installation.status === 'valid' && project.checkout.snapshot &&
        !project.requests.length && !project.savedRuns ? 'Read the relevant private note with pcw work show ID --json. Verify scope before acting.'
    : idle && suite ? suite.nextAction : project.nextAction;
  return {...project, ...(guidance && {guidance}), ...(suite && {suite, claims: suite.evaluation?.status ?? 'unchecked'}), nextAction};
}

export function candidateLine(checkout) {
  return checkout.candidate ? 'Checked out: ' + candidateLabel(checkout.candidate) : '';
}

export function suiteLines(suite, guidance, details = false) {
  const lines = [];
  if (guidance?.status === 'hold') lines.push('Guidance on hold: ' + guidance.ref);
  for (const item of guidance?.documents ?? []) lines.push(item.task + ' guide: ' + item.ref + ' (' + item.location + ') ' + item.path);
  if (guidance?.records) lines.push('Project records: ' + guidance.records.root);
  if (suite?.evaluation) {
    if (suite.selectedTarget?.role === 'workspace') lines.push('Review workspace only. Selected checkout not covered.');
    if (suite.selectedTarget?.role === 'dependency') lines.push('Selected checkout is a dependency only.');
    lines.unshift(...certificateLines(suite.certificates, details));
    lines.push('Recorded claims: ' + suite.evaluation.status + '. Live targets: ' + suite.liveTargets +
      '.', ...dependencyLines(suite.dependencyReview, details));
    const detached = suite.checks?.filter(row => row.candidate?.branch === null) ?? [];
    if (detached.length) lines.push('Detached targets: ' + detached.slice(0, 5).map(row =>
      row.targetId + ' at ' + row.candidate.commit.slice(0, 12)).join(', ') +
      (detached.length > 5 ? ' and ' + (detached.length - 5) + ' more' : '') + '. Confirm the intended revision.');
  } else if (suite) lines.push('Suite on hold (' + suite.reason + '). Claims unchecked.');
  else lines.push('No review suite connected. Existing certificates may be elsewhere.');
  return lines;
}

export async function runProjectCli([command, ...args], io) {
  const json = args.includes('--json');
  const details = command === 'status' && args.includes('--details');
  const options = args.filter(arg => arg !== '--json' && arg !== '--details');
  if (args.length !== options.length + Number(json || details) ||
      (options.length && (options.length !== 2 || options[0] !== '--target' || !options[1] || options[1].startsWith('--') ||
        args[args.indexOf('--target') + 1] !== options[1]))) {
    if (json) io.stdout.write(stableStringify({ok: false, error: {code: 'project.usage'}}));
    else io.stderr.write('Usage: pcw ' + command + ' [--target DIR] ' + (command === 'status' ? '[--json | --details]' : '[--json]') + '\n');
    return 2;
  }
  const target = options[1] ?? '.';
  const result = command === 'doctor'
    ? await projectReport(target, {diagnostics: true, includeEvidence: false})
    : await projectStatus(target);
  const {installation, checkout, nextAction, suite} = result;
  const lines = ['Project: ' + displayPath(resolve(options[1] ?? '.'))];
  if (resolve(options[1] ?? '.') !== process.cwd()) lines.push('PCW installed in ' + displayPath(process.cwd()));
  lines.push(installationLine(installation, command === 'doctor'), checkout.status === 'unavailable'
    ? 'Git: unavailable here (a separate client directory is fine).'
    : 'Git: ' + checkout.status + '  ·  ' + checkout.changeCount + (checkout.changeCount === 1 ? ' changed path' : ' changed paths'));
  if (checkout.hint) lines.push(checkout.hint);
  if (command === 'doctor') {
    lines.push('Node: ' + process.version);
    if (installation.status !== 'blocked') lines.push('Pinned package, lockfile and distribution: verified');
    if (installation.installationDigest || checkout.snapshot) lines.push('Use pcw doctor --json for identifiers.');
  } else {
    if (checkout.candidate) lines.push(candidateLine(checkout));
    lines.push(...suiteLines(suite, result.guidance, details), ...workLines(result.work).filter(line => line !== nextAction));
    if (result.requests.length) lines.push(progressLine(result));
    const ordered = prioritized(result.requests);
    for (const {latest, history} of ordered.slice(0, 5)) {
      if (history.length) lines.push('Version ' + (history.length + 1) + ' · Previous versions available in pcw resume');
      lines.push(displayPath(latest.question) + ' · ' + (latest.review ? reviewLabel(latest.review) : 'Draft') +
        (latest.comparison === 'matched' ? '' : ' · Historical only · ' + latest.impact));
      if (latest.previous) lines.push('Prior version: ' + (latest.previous.state === 'draft' ? 'Draft' : reviewLabel(latest.previous)));
      if (latest.review?.reason) lines.push(latest.review.reason);
    }
    if (ordered.length > 5) lines.push((ordered.length - 5) + ' more. Open npx pcw resume or use status --json.');
    if (result.savedRuns) lines.push('Saved review shortcuts: ' + result.savedRuns + ' (not checked).');
  }
  if (result.warning && result.warning !== nextAction) lines.push(result.warning);
  lines.push('Next: ' + nextAction);
  io.stdout.write(json ? stableStringify({ok: true, result}) : lines.join('\n') + '\n');
  return installation.status === 'blocked' ? 2 :
    result.work?.status === 'hold' || suite?.status === 'hold' || result.guidance?.status === 'hold' || result.warning || installation.status !== 'valid' || checkout.status === 'unavailable' ? 1 : 0;
}
