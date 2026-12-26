/** @copyright Copyright (c) 2026 LindemannRock */
import {identity, notebook, requestText, versions} from './notebook.mjs';
import {reviewFor, stages} from './review.mjs';
import {displayPath} from './status-cli.mjs';
import {resolve} from 'node:path';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {inspectCheckout} from '@proof-carrying-workflows/suite-store/tracking';
import {inspectSetup, InstallationError} from './installation.mjs';

function remedy(code) {
  if (code === 'installation.partial') return 'Recover the missing record from a trusted backup. Do not replace the surviving file.';
  if (code === 'installation.identity-mismatch') return 'Check the intended package version and saved installation digest before updating.';
  if (code === 'installation.package-conflict') return 'Resolve the legacy CLI conflict before continuing.';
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

export function installationLine(setup) {
  if (setup.status === 'blocked') return 'Setup blocked: ' + setup.code;
  return 'PCW ' + setup.packageVersion + '  ·  ' + (setup.status === 'valid'
    ? 'Installation verified  ·  ' + setup.profileId : 'Installed, not initialized');
}

export async function projectReport(target, {diagnostics = false, includeEvidence = true} = {}) {
  const installation = await setupState();
  let checkout;
  try {
    const snapshot = await inspectCheckout(resolve(target));
    checkout = {...snapshot, status: snapshot.changeCount ? 'dirty' : 'clean'};
  } catch {
    checkout = {status: 'unavailable'};
  }
  const key = await identity(target).catch(() => null);
  const {notes, warning} = key ? await notebook(target) : {notes: []};
  const local = notes.filter(note => note.target === resolve(target) && note.key === key && note.kind !== 'project');
  const requests = local.filter(note => note.kind === 'request').map(note => ({
    id: note.id, question: note.question, expected: note.expected, snapshot: note.snapshot, created: note.created,
    ...(note.previousId && {previousId: note.previousId}), ...(note.files && {files: note.files}),
    comparison: !checkout.snapshot ? 'unknown' : note.snapshot === checkout.snapshot ? 'matched' : 'changed',
  }));
  for (const request of requests) {
    const review = await reviewFor(local.find(note => note.id === request.id), installation);
    if (review) request.review = includeEvidence ? review : {
      state: review.state, ...(review.updated !== undefined && {updated: review.updated}),
    };
  }
  const savedRuns = local.filter(note => note.kind === 'run').length;
  const current = versions(requests);
  const single = current.length === 1 ? current[0].latest : null;
  const progress = {
    'externally-authorized': 'Open the approved request to assign an investigator.',
    'in-progress': 'Return the investigator’s findings and evidence to this request.',
    'awaiting-validation': 'Have a different person or session independently verify the findings.',
    validated: 'No further action for this review. Check other requirements separately.',
    'validation-rejected': 'Discuss the rejection with the owner before requesting new work.',
    hold: 'Stop and recover the original review records.',
  };
  const nextAction = installation.advice ?? warning ?? (installation.status !== 'valid'
    ? 'Run npx pcw init in an interactive terminal to set up this project.'
    : checkout.status === 'unavailable' ? 'Use --target DIR to select a readable Git root with a commit.'
    : savedRuns ? 'Open saved work in npx pcw to check the recorded review before starting another.'
    : single?.review?.state === 'hold' ? progress.hold
    : single?.comparison === 'changed' ? 'Review what changed. Earlier decisions apply only to the original files.'
    : single?.review ? progress[single.review.state]
    : requests.length ? 'Open saved work in npx pcw to review the scope and next step.'
    : checkout.status === 'dirty' ? 'Review uncommitted changes before recording an observation.'
    : 'Use npx pcw to prepare a review request, or check a saved handoff.');
  const summary = {kind: 'project', installation, checkout, claims: 'unchecked', ...(warning ? {warning} : {}), nextAction};
  // Diagnostics can be copied into support requests. Keep local review content out.
  return diagnostics ? summary : {...summary, requests, savedRuns};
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
    'Recorded review: ' + stages[run.state][0],
    request.comparison !== 'matched' && 'Historical only. Verify the current files separately.'].filter(Boolean).join('\n');
}

export async function runProjectCli([command, ...args], io) {
  const json = args.includes('--json');
  const options = args.filter(arg => arg !== '--json');
  if (args.length !== options.length + Number(json) ||
      (options.length && (options.length !== 2 || options[0] !== '--target' || !options[1] || options[1].startsWith('--') ||
        args[args.indexOf('--target') + 1] !== options[1]))) {
    if (json) io.stdout.write(stableStringify({ok: false, error: {code: 'project.usage'}}));
    else io.stderr.write('Usage: pcw ' + command + ' [--target DIR] [--json]\n');
    return 2;
  }
  const result = await projectReport(options[1] ?? '.', {diagnostics: command === 'doctor', includeEvidence: false});
  const {installation, checkout, nextAction} = result;
  const lines = ['Project: ' + displayPath(resolve(options[1] ?? '.'))];
  if (resolve(options[1] ?? '.') !== process.cwd()) lines.push('PCW installed in ' + displayPath(process.cwd()));
  lines.push(installationLine(installation), checkout.status === 'unavailable'
    ? 'Git: unavailable here (a separate client directory is fine).'
    : 'Git: ' + checkout.status + '  ·  ' + checkout.changeCount + (checkout.changeCount === 1 ? ' changed path' : ' changed paths'));
  if (command === 'doctor') {
    lines.push('Node: ' + process.version);
    if (installation.status !== 'blocked') lines.push('Pinned package, lockfile and distribution: verified');
    if (installation.status === 'valid') lines.push('Installation digest: ' + installation.installationDigest);
    if (checkout.snapshot) lines.push('Snapshot: ' + checkout.snapshot);
  } else {
    for (const {latest, history} of versions(result.requests)) {
      if (history.length) lines.push('Version ' + (history.length + 1) + ' · Previous versions available in pcw resume');
      lines.push(describeRequest(latest, checkout));
    }
    if (result.savedRuns) lines.push('Saved review shortcuts: ' + result.savedRuns + ' (not checked).');
    if (!result.requests.length) lines.push('Has this been reviewed? PCW cannot tell. A review may already exist.');
  }
  lines.push('Suite claims unchecked. Use suite status to verify recorded claims.');
  if (result.warning && result.warning !== nextAction) lines.push(result.warning);
  lines.push('Next: ' + nextAction);
  io.stdout.write(json ? stableStringify({ok: true, result}) : lines.join('\n') + '\n');
  return installation.status === 'blocked' ? 2 :
    result.warning || installation.status !== 'valid' || checkout.status === 'unavailable' ? 1 : 0;
}
