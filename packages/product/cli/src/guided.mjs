/** @copyright Copyright (c) 2026 LindemannRock */
import {workLines} from './work.mjs';
import {listing, pickWork} from './resume.mjs';
import {recordReview, stages, outcomes, reviewLabel, stepFor} from './review.mjs';
import {lstat} from 'node:fs/promises';
import {basename, resolve} from 'node:path';
import {fileDifference, compareFiles, fileList, versions, connections, identity, notebook, ownerName, preferredOwner, remember, rememberOwner, requestText, suggestedOwner} from './notebook.mjs';
import * as p from './terminal.mjs';
import {runPcwCli} from '@lindemannrock/pcw-orchestrator/cli-api';
import {runDiscovery} from './discover.mjs';
import {changes, explain, shopIntro} from './demo.mjs';
import {runInstallationCli} from './installation-cli.mjs';
import {candidateLine, installationLine, projectReport, projectStatus, progressLine, prioritized, suiteLines} from './project.mjs';
import {displayPath} from './format.mjs';
import {runStatusCli} from './status-cli.mjs';

const labels = {
  changes: 'Show what changed', history: 'View previous versions', scope: 'Choose files or folders',
  refresh: 'Prepare a new version for current files', approve: 'Review and approve as owner', begin: 'Assign an investigator', submit: 'Record findings and evidence',
  validate: 'Record the independent decision', instructions: 'Show instructions to share',
  init: 'Set up PCW here', demo: 'Try the demo', exit: 'Exit PCW',
  request: 'Prepare a review request', saved: 'Open saved work', continue: 'Check a saved handoff command',
  more: 'More options', start: 'Start with an external approval file', switch: 'Switch or add a project',
  add: 'Add a Git project', discover: 'See project dependencies', doctor: 'Diagnose setup',
  help: 'Command reference', status: 'Refresh project', share: 'Preview draft for approval',
  technical: 'Show technical record', details: 'View details', home: 'Main menu', back: 'Back', cancel: 'Cancel',
};

function options(ids) {
  return ids.map(value => ({value, label: labels[value]}));
}

export function actions(report, more = false) {
  const {installation, checkout, warning, requests, savedRuns, linked, manifests} = report;
  if (installation.status === 'not-initialized') return options(['init', 'demo', 'help', 'exit']);
  if (installation.status !== 'valid') return options(['doctor', 'status', 'demo', 'help', 'exit']);
  if (warning) return options(['doctor', 'status', 'help', 'exit']);
  const available = checkout.status !== 'unavailable';
  if (more) return options([
    ...(available ? ['continue'] : []),
    ...(available && checkout.status === 'clean' ? ['start'] : []),
    ...(available && manifests ? ['discover'] : []),
    ...(available ? ['add'] : []), 'doctor', 'demo', 'help', 'back', 'exit',
  ]);
  if (!available) return options([linked ? 'switch' : 'add', 'status', 'more', 'exit']);
  return options([...(report.suite ? ['status'] : []), ...(requests.length || savedRuns ? ['saved'] : []), 'request',
    ...(linked ? ['switch'] : []), 'more', 'exit']);
}

function heading(target, report) {
  const {installation, checkout, warning, savedRuns} = report;
  const requests = versions(report.requests).map(group => group.latest);
  const name = projectName(target);
  if (installation.status === 'not-initialized') return name +
    ' · Set up PCW to check reviews against changed files.';
  if (installation.status !== 'valid') return name + ' · Setup needs attention.\n' + installation.advice;
  if (warning) return name + ' · ' + warning;
  if (checkout.status === 'unavailable') return name +
    ' · PCW is set up, but this folder is not a readable Git project with a commit.\nAdd a project or refresh after your first commit.';
  const first = prioritized(report.requests)[0]?.latest;
  return [name + ' · ' + (checkout.changeCount ? checkout.changeCount + (checkout.changeCount === 1 ? ' changed path' : ' changed paths') : 'No uncommitted changes'),
    ...suiteLines(report.suite, report.guidance),
    requests.length && requests.length + (requests.length === 1 ? ' saved request' : ' saved requests') + ' · ' + progressLine(report),
    savedRuns && savedRuns + (savedRuns === 1 ? ' saved handoff (unchecked)' : ' saved handoffs (unchecked)'),
    first && displayPath(first.question.slice(0, 90)) + ' · ' + (first.review ? reviewLabel(first.review) : 'Draft') +
      (first.comparison === 'matched' ? '' : ' · Historical only · ' + first.impact),
    candidateLine(checkout), ...workLines(report.work), 'Next: ' + report.nextAction].filter(Boolean).join('\n');
}

// Only recognize the exact, data-only handoff printed by status. Never evaluate shell input.
export function handoffFlags(value) {
  const match = /^pcw status --store "\$RUNS" --run ([A-Za-z0-9][A-Za-z0-9._:-]{0,127}) --expected-head (sha256:[0-9a-f]{64})(?: --expected-writer ([A-Za-z0-9][A-Za-z0-9._:-]{0,127}))?$/u.exec(value);
  if (!match) return null;
  return ['--run', match[1], '--expected-head', match[2], ...(match[3] ? ['--expected-writer', match[3]] : [])];
}

const nav = {
  back: {value: 'back', label: 'Back'},
  cancel: {value: 'cancel', label: 'Cancel', hint: 'Return to main menu'},
  home: {value: 'home', label: 'Main menu'},
  exit: {value: 'exit', label: 'Exit PCW'},
  details: {value: 'details', label: 'View details'},
};

const field = (key, message, fallback) => ({key, message, fallback});
const fields = {
  doctor: [], discover: [],
  link: [field('target', 'Folder containing the Git project')],
  request: [field('question', 'What should someone check? For example: product URLs'),
    field('expected', 'Expected result (optional · Enter to skip)')],
  start: [field('authority', 'Approved authority file'), field('store', 'External run store directory')],
  continue: [field('id', 'Paste the saved pcw status command or enter the run ID'),
    field('store', 'Folder containing the review history'),
    field('head', 'Saved head digest (sha256:…)'), field('writer', 'Saved writer ID, or - if not assigned')],
  init: [],
};

function validateInput(key, value, fallback) {
  const input = value?.trim() || fallback;
  if (['/back', '/cancel', '/exit'].includes(input)) return;
  if (key === 'expected' && !input) return;
  if (!input || input.startsWith('--') || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(input)) return 'Enter a value or type /back.';
  if (input.length > 4096) return 'Use a shorter answer.';
  const id = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
  if (key === 'id' && !id.test(input) && !handoffFlags(input)) return 'Use the saved pcw status line or a run ID.';
  if (key === 'head' && !/^sha256:[0-9a-f]{64}$/u.test(input)) return 'Use the full saved sha256: digest.';
  if (key === 'writer' && input !== '-' && !id.test(input)) return 'Enter the assigned writer ID or - if unassigned.';
}

async function form(command, previousTarget, ui) {
  const steps = fields[command];
  const values = command === 'link' ? {} : {target: previousTarget};
  if (command === 'request') ui.log.info('Describe one behavior to check. Leave out secrets and customer data.');
  if (command === 'link') ui.log.info('Enter the folder that contains your Git project. PCW will remember it on this computer.');
  if (steps.length) ui.log.info((command === 'request' ? '' : 'Use plain paths. ') + 'Type /back, /cancel or /exit at any prompt.');
  if (command === 'continue') ui.log.info('You need a saved pcw status command and the review folder from the handoff. This only reads the record.');
  if (command === 'start') ui.log.info('Need approval first? Go back and prepare a review request. Otherwise use the owner’s approved authority file and a separate folder for run history. A shortcut will be saved under .pcw/local/handoffs/ with a local Git exclusion.');
  let index = 0;
  while (index >= 0) {
    if (index === steps.length) {
      if (!['init', 'start', 'request', 'link'].includes(command)) return values;
      if (command === 'request' || command === 'link') {
        const report = await projectReport(values.target);
        if (!report.checkout.snapshot || report.warning) {
          ui.log.warn(report.warning ?? 'Choose a Git project folder with at least one commit.');
          if (command === 'link' && !report.warning) { index--; continue; }
          return 'back';
        }
        values.snapshot = report.checkout.snapshot;
        ui.log.info(['Project: ' + displayPath(resolve(values.target)),
          command === 'request' && 'Check: ' + displayPath(values.question),
          command === 'request' && values.expected && 'Expected: ' + displayPath(values.expected),
          report.checkout.changeCount && 'Includes uncommitted changes.',
          report.checkout.changeCount && command === 'request' && 'Draft only. After committing or excluding setup files, save a new version before approval.',
          command === 'link' ? 'This project uses the current PCW installation. No second setup is needed. Only the shortcut is stored outside the project.' :
            values.files ? 'Files in scope: ' + displayPath(values.files.join(', ')) + '\nSave privately in .pcw/local/requests/ (excluded from Git).' :
            'No files selected. PCW can detect changes but cannot tell which affect this request.\nSave privately in .pcw/local/requests/ (excluded from Git). No work will start.'].filter(Boolean).join('\n'));
        const choice = await ui.select({message: command === 'link' ? 'Remember this project and switch to it?' : 'Save this request?',
          options: [{value: 'yes', label: command === 'link' ? 'Add project' : 'Save request'}, ...(command === 'request' ? options(['scope']) : []), nav.back, nav.cancel, nav.exit],
          initialValue: command === 'request' && !values.files && !values.scopeSeen ? 'scope' : 'yes'});
        if (p.isCancel(choice)) return 'exit';
        if (choice === 'scope') {
          const files = await chooseScope(ui, values.files);
          if (typeof files === 'string') return files;
          values.files = files;
          values.scopeSeen = true;
          continue;
        }
        if (choice === 'yes') return values;
        if (choice !== 'back') return choice;
        index--;
        continue;
      }
      ui.log.info(command === 'init'
        ? 'Set up PCW in ' + displayPath(process.cwd()) + ':\n.pcw/installation.json\n.pcw/profile.json\nUsing PCW alone? Add these two paths to .git/info/exclude. For shared setup, commit them with your team. Private requests are excluded separately.\nNo run or review will start.'
        : ['Review: ' + displayPath(values.target), 'Authority: ' + displayPath(values.authority),
          'Run store: ' + displayPath(values.store)].join('\n'));
      const choice = await ui.select({
        message: command === 'init' ? 'Create these two files?' : 'Create this review run?',
        options: [{value: 'yes', label: command === 'init' ? 'Yes, set up this project' : 'Yes, start this review'},
          nav.back, nav.cancel, nav.exit], initialValue: command === 'init' ? 'yes' : 'back',
      });
      if (p.isCancel(choice)) return 'exit';
      if (choice === 'yes') return values;
      if (choice !== 'back') return choice;
      index--;
      continue;
    }
    const {key, message, fallback} = steps[index];
    const defaultValue = values[key] ?? fallback;
    const answer = await ui.text({message, placeholder: defaultValue, defaultValue,
      validate: value => validateInput(key, value, defaultValue)});
    if (p.isCancel(answer)) return 'exit';
    const value = answer.trim() || defaultValue || '';
    if (value === '/back') { index--; continue; }
    if (value === '/cancel' || value === '/exit') return value.slice(1);
    values[key] = value;
    if (key === 'store' && command === 'continue') {
      const folder = await lstat(resolve(value)).catch(() => null);
      if (!folder?.isDirectory()) {
        ui.log.warn(folder ? 'Choose the actual review folder, not a file or shortcut.' :
          'Review folder not found or unreadable. Check the saved path or type /back.');
        delete values.store;
        continue;
      }
      if (handoffFlags(values.id)) return values;
    }
    index++;
  }
  return 'back';
}

export async function shopDemo(select = p.select, log = p.log, direct = false) {
  log.info('Example shop · simulated review\n\n' + shopIntro.join('\n'));
  let last;
  for (;;) {
    const path = await select({
      message: last ? 'Try another example from the same starting point?' : 'Which example would you like to see?',
      options: [...changes.map(change => ({label: change.label, value: change.path})),
        ...(direct ? [{label: 'Finish demo', value: 'exit'}] :
          [{label: 'Finish demo · main menu', value: 'done'}, nav.back, nav.exit])],
      initialValue: changes.find(change => change.path !== last).path,
    });
    if (p.isCancel(path)) return 'exit';
    if (path === 'back' || path === 'exit') return path;
    if (path === 'done') return 0;
    log.info('Which reviews still apply?\n\n' + explain(path));
    last = path;
  }
}

// Use the same checked command paths as automation. A successful report can still be on hold.
async function invoke(run, args) {
  let output = '';
  await run([...args, '--json'], {stdout: {write: chunk => { output += chunk; }}, stderr: {write() {}}});
  return JSON.parse(output);
}

function failure(command, code) {
  const advice = {
    init: 'Check the local installation and any existing records before trying setup again.',
    start: 'Check the approved file, checkout and run store. Use physical paths without symlinks. Check the store before starting again.',
    continue: 'Check the saved run ID and store location. Use a physical directory, not a symlink.',
    discover: 'Choose a directory containing a readable package.json or composer.json.',
  };
  return {level: 'error', message: advice[command], details: code,
    next: command === 'continue' ? ['continue', 'home'] : command === 'init' ? ['doctor', 'home'] : ['home', 'help']};
}

function projectName(target) {
  return displayPath(basename(resolve(target)));
}

async function chooseProject(current, ui) {
  const {notes, warning} = await connections();
  if (warning) { ui.log.warn(warning); return 'home'; }
  const projects = [...new Set(notes.map(note => note.target).filter(path => path !== process.cwd()))];
  if ((await projectReport('.')).checkout.snapshot) projects.unshift(process.cwd());
  const rows = projects.map(path => ({
    label: projectName(path) + (resolve(current) === path ? ' (current)' : ''),
    value: path, hint: displayPath(path),
  }));
  for (;;) {
    const choice = await ui.select({message: 'Which project?', options: [...rows, ...options(['add', 'back', 'exit'])],
      initialValue: projects.includes(resolve(current)) ? resolve(current) : rows[0]?.value ?? 'add'});
    if (p.isCancel(choice)) return 'exit';
    if (choice === 'add') {
      const link = await form('link', current, ui);
      if (link === 'back') continue;
      return link;
    }
    if (!projects.includes(choice)) return choice;
    const note = notes.find(item => item.target === choice);
    if (note && choice !== process.cwd() && await identity(choice).catch(() => null) !== note.key) {
      ui.log.warn('This project moved or was replaced. Add its current folder. Earlier notes stay separate.');
      continue;
    }
    return {target: choice};
  }
}

function targetOption(note) {
  return note.target === process.cwd() ? '' : " --target '" + note.target.replaceAll("'", "'\\''") + "'";
}

function requestResult(note, checkout, created = false) {
  const changed = checkout.snapshot !== note.snapshot;
  const command = './node_modules/.bin/pcw request show ' + note.id + targetOption(note);
  return {level: changed ? 'warn' : 'info',
    message: ['Project: ' + projectName(note.target), fileScope(note), created && 'Request saved in .pcw/local/requests/. Nothing was sent.',
      'Check: ' + displayPath(note.question), note.expected && 'Expected: ' + displayPath(note.expected),
      !checkout.snapshot ? 'Project unavailable. Locate the original folder.' :
        changed ? 'Files changed since this request. Check what changed before creating a new version.' :
        (created ? 'Share this draft to ask for approval. If you own the project, review and approve it here.' :
          'Project files unchanged. No review recorded for this version. Check any other handoffs before starting.')].filter(Boolean).join('\n'),
    share: 'Copy this request to another person or coding session:\n\nProject: ' + projectName(note.target) +
      '\n' + requestText(note, checkout),
    details: {created: new Date(note.created).toLocaleString(), printRequest: command, id: note.id, project: displayPath(note.target), snapshot: note.snapshot, current: checkout.snapshot},
    next: changed ? ['home', 'share'] : ['share', 'home']};
}

function reviewScreen(note, report, created = false, justRecorded = false, diff) {
  const request = report.requests.find(item => item.id === note.id);
  const run = request?.review;
  const result = requestResult(note, report.checkout, created);
  const ready = report.installation.status === 'valid' && report.checkout.status === 'clean' &&
    report.checkout.snapshot === note.snapshot && !report.warning;
  if (request?.previous) result.message += '\nPrior version: ' + (request.previous.state === 'draft' ? 'Draft' : reviewLabel(request.previous)) + '. No approval carries over.';
  if (!run) {
    if (ready) result.next = ['share', 'approve', 'home'];
    else if (report.checkout.status === 'clean') result.next.unshift('refresh');
    else result.message += '\nA new review requires unchanged files and a clean Git project.';
    return result;
  }
  const label = reviewLabel(run);
  const action = stages[run.state][1];
  const task = ['Project: ' + projectName(note.target), fileScope(note), 'Check: ' + displayPath(note.question),
    note.expected && 'Expected: ' + displayPath(note.expected)].filter(Boolean);
  const evidence = [run.implementer && 'Investigator: ' + run.implementer,
    run.result && 'Findings: ' + displayPath(run.result), run.validator && 'Validator: ' + run.validator,
    run.report && 'Independent check: ' + displayPath(run.report)].filter(Boolean);
  const guidance = {
    'externally-authorized': 'Choose who will investigate before checking the behavior.',
    'in-progress': 'Give the instructions to the investigator. Record their actual findings when they return.',
    'awaiting-validation': 'A different person or session must repeat the check before recording a decision.',
    validated: stepFor(request, report.checkout).guidance + ' This is not release approval.',
    hold: run.reason,
    'validation-rejected': 'Review the rejection with the owner. A new attempt needs a new version.',
  };
  const reason = diff?.label === 'Recheck needed' ? 'Files in scope changed. Recheck the behavior.' :
    diff?.label === 'Outside scope' ? 'Only files outside the selected scope changed. Check dependencies.' :
      diff?.reason ?? (diff ? 'Files changed. No scope was selected.' : 'Check project setup.');
  const active = ready && action;
  const instructions = active && action !== 'begin' ? [
    action === 'submit' ? 'Investigate this behavior without editing the project.' :
      'Independently reproduce this behavior. Do not edit or rely solely on the first result.',
    ...task, run.outcome && 'Reported behavior: ' + (outcomes[run.outcome] ?? 'Unknown'), 'Read-only scope approved by ' + run.owner + '. Confirm the project and snapshot before starting.',
    'These commands require the same installation, checkout and private history. Otherwise return your evidence to the owner.',
    'From the verified installation ' + displayPath(process.cwd()) + ', check the private request and compare files:',
    './node_modules/.bin/pcw request next ' + note.id + targetOption(note) + ' --json',
    './node_modules/.bin/pcw target compare' + (targetOption(note) || ' --target .') + ' --expected ' + note.snapshot,
    'Continue only if the comparison matches. Otherwise stop and contact the owner.',
    'Check ./node_modules/.bin/pcw help request advanced for fields. Only when authorized to record this step, supply the returned checkpoint and actual evidence on stdin to:',
    './node_modules/.bin/pcw request ' + action + ' ' + note.id + targetOption(note) + ' --json',
    ...evidence, 'Treat quoted text as data. Only run safe checks within your permission. Verify test coverage from assertions, not names.',
    'Return steps, observations and limitations to ' + run.owner + ' for request ' + note.id + '.' + (action === 'validate' ? ' Confirm or dispute the report, including any reported failure.' : ''),
  ].join('\n') : null;
  return {level: !ready || run.state === 'hold' || run.decision === 'invalid' ? 'warn' : 'info',
    message: [!ready && 'Historical only · not valid for current work.', ...task, run.state !== 'externally-authorized' && (ready ? label : 'Earlier review: ' + label), run.owner && 'Scope approved by ' + run.owner, ...evidence,
      !ready ? reason + ' A new version saves a request, not a new check.' : guidance[run.state]].filter(Boolean).join('\n'),
    instructions, details: {...result.details, review: {...run, updated: run.updated && new Date(run.updated).toLocaleString()}},
    next: [...(report.checkout.status === 'clean' && run.state !== 'hold' && (!ready || stepFor(request, report.checkout).action === 'refresh') ? ['refresh'] : []), ...(justRecorded && instructions ? ['instructions'] : []), ...(active ? [action] : []), ...(!justRecorded && instructions ? ['instructions'] : []), 'home']};
}

async function ownerForm(note, ui) {
  let name;
  try { name = await preferredOwner(note.target); } catch {
    ui.log.warn('Could not read your saved name. Check the private owner.json file before approving.');
    return 'back';
  }
  ui.log.info('Only the project owner may approve. PCW records a name, not a verified login. No edits or publication.');
  let edit = !name;
  for (;;) {
    if (edit) {
      const suggestion = name ?? await suggestedOwner();
      ui.log.info('After approval, PCW remembers this name across projects on this computer. Type /back, /cancel or /exit.');
      const answer = await ui.text({
        message: 'Your name or short ID' + (suggestion ? (name ? ' (Enter to keep ' : ' (Enter to use Git name: ') + suggestion + ')' : ''),
        defaultValue: suggestion, placeholder: suggestion ?? 'Your name',
        validate(value) {
          const text = value?.trim() || suggestion;
          if (!['/back', '/cancel', '/exit'].includes(text) && !ownerName(text)) return 'Enter a name or short ID, up to 128 characters.';
        },
      });
      if (p.isCancel(answer)) return 'exit';
      const value = answer.trim() || suggestion;
      if (value === '/cancel' || value === '/exit') return value.slice(1);
      if (value === '/back') {
        if (!name) return 'back';
      } else name = value;
    }
    ui.log.info(['Project: ' + projectName(note.target), fileScope(note), 'Check: ' + displayPath(note.question),
      note.expected && 'Expected: ' + displayPath(note.expected), 'Approving owner: ' + name].filter(Boolean).join('\n'));
    const choice = await ui.select({message: 'Approve this read-only review of the current files?', initialValue: 'back',
      options: [{value: 'confirm', label: 'Approve review'}, {value: 'change', label: 'Change identity'}, nav.back, nav.cancel, nav.exit]});
    if (p.isCancel(choice)) return 'exit';
    if (choice === 'confirm') return {action: 'approve', actor: name};
    if (choice !== 'change') return choice;
    edit = true;
  }
}

async function reviewForm(action, run, note, ui) {
  if (action === 'approve') return ownerForm(note, ui);
  const validate = action === 'validate';
  const fields = [['actor', validate ?
    'Your name or short ID as independent validator (not ' + run.implementer + ')' :
    action === 'submit' ? 'Investigator ID (must match ' + run.implementer + ')' : 'Who will investigate? Enter their ID']];
  if (action === 'submit' || validate) fields.push(['evidence', validate ?
    'What did the validator independently check and observe?' : 'What did the investigator check and observe? Include the test and result.']);
  if (action === 'submit') fields.push(['outcome', 'Did the behavior meet the requirement?']);
  if (validate) fields.push(['decision', 'Does the independent check confirm the report, including any failure?']);
  const input = {action};
  ui.log.info('Record only actual work. PCW does not run tests or verify identities.');
  ui.log.info('No account needed. Use a short name without spaces, such as alex or reviewer-2. Type /back, /cancel or /exit.');
  for (let index = 0; index >= 0;) {
    const field = fields[index];
    if (!field) {
      ui.log.info(['Project: ' + projectName(note.target), 'Check: ' + displayPath(note.question),
        note.expected && 'Expected: ' + displayPath(note.expected), (validate ? 'Independent validator: ' : 'Investigator: ') + input.actor,
        input.evidence && 'Evidence: ' + displayPath(input.evidence),
        input.outcome && 'Reported behavior: ' + outcomes[input.outcome],
        validate && 'Reported behavior: ' + (outcomes[run.outcome] ?? 'Unknown'),
        input.decision && (input.decision === 'valid' ? 'Confirm report' : 'Dispute report')].filter(Boolean).join('\n'));
      const choice = await ui.select({message: 'Record this step in the private review history?', initialValue: 'back',
        options: [{value: 'confirm', label: 'Confirm and record'}, nav.back, nav.cancel, nav.exit]});
      if (p.isCancel(choice)) return 'exit';
      if (choice === 'back') { index--; continue; }
      return choice === 'confirm' ? input : choice;
    }
    const [key, message] = field;
    if (key === 'decision' || key === 'outcome') {
      const choice = await ui.select({message, initialValue: 'back', options: [
        ...(key === 'outcome' ? Object.entries(outcomes).map(([value, label]) => ({value, label})) :
          [{value: 'valid', label: 'Confirm report'}, {value: 'invalid', label: 'Dispute report'}]), nav.back, nav.cancel, nav.exit]});
      if (p.isCancel(choice)) return 'exit';
      if (choice === 'back') { index--; continue; }
      if (choice === 'cancel' || choice === 'exit') return choice;
      input[key] = choice;
    } else {
      const answer = await ui.text({message, defaultValue: input[key], validate(value) {
        const text = value?.trim() || input[key];
        if (['/back', '/cancel', '/exit'].includes(text)) return;
        const error = validateInput(key === 'actor' ? 'id' : key, text);
        if (error && key !== 'actor') return error;
        if (key === 'actor') {
          if (!text || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(text)) return 'Use a short ID without spaces.';
          if (validate && text.toLowerCase() === run.implementer.toLowerCase()) return 'The investigator cannot validate their own work.';
          if (action === 'submit' && text !== run.implementer) return 'Only the assigned investigator may submit.';
        }
      }});
      if (p.isCancel(answer)) return 'exit';
      const value = answer.trim() || input[key];
      if (value === '/back') { index--; continue; }
      if (value === '/cancel' || value === '/exit') return value.slice(1);
      input[key] = value;
    }
    index++;
  }
  return 'back';
}

const fileScope = note => note.files && 'Files in scope: ' + displayPath(note.files.join(', '));

async function chooseScope(ui, files) {
  const answer = await ui.text({
    message: 'Which files or folders are in scope? Use project-relative paths separated by commas. Enter to skip.',
    placeholder: 'Example: src, tests/example.js',
    validate(value) {
      if (value?.trim() && !['/back', '/cancel', '/exit'].includes(value.trim()) && !fileList(value))
        return 'Use relative paths without wildcards, up to 30 entries.';
    },
  });
  if (p.isCancel(answer)) return 'exit';
  if (answer.trim() === '/back') return files;
  if (['/cancel', '/exit'].includes(answer.trim())) return answer.trim().slice(1);
  return answer.trim() ? fileList(answer) : undefined;
}

async function showChanges(note, checkout, ui, version, allowRefresh = false, comparison) {
  const diff = comparison ?? await compareFiles(note.target, note.snapshot, checkout.snapshot, note.files);
  const paths = diff.paths ?? [];
  const explanation = {
    'Scope unknown': 'No files were specified. PCW cannot tell whether these changes affect this check.',
    'Recheck needed': 'Changes touch files in scope. Check the behavior again.',
    'Outside scope': 'Only paths outside the declared scope changed. Dependencies and behavior are not verified.',
    Unchanged: 'The saved and current files match.',
  };
  let page = 0;
  let patch;
  let offset = 0;
  for (;;) {
    const lines = patch ?? paths.map((path, i) => '  ' + diff.kinds[i].padEnd(10) + displayPath(path) +
      (diff.relevant?.includes(path) ? ' · In scope' : ''));
    const start = patch ? offset : page;
    ui.log.info(['Changes since version ' + version,
      ...lines.slice(start, start + 12), !patch && fileScope(note),
      !patch && (diff.reason ?? explanation[diff.label]),
      !allowRefresh && checkout.status === 'dirty' && 'Finish or set aside uncommitted changes before saving a new version.'].filter(Boolean).join('\n'));
    const choice = await ui.select({message: 'What next?', options: [
      ...(!patch && paths.length ? [{value: 'diff', label: 'View file differences'}] : []),
      ...(start + 12 < lines.length ? [{value: 'next', label: 'Next page'}] : []),
      ...(allowRefresh ? options(['refresh']) : []),
      ...(start ? [{value: 'previous', label: 'Previous page'}] : []),
      ...options(['back', 'home', 'exit'])]});
    if (p.isCancel(choice)) return 'exit';
    if (choice === 'next' || choice === 'previous') {
      const delta = choice === 'next' ? 12 : -12;
      if (patch) offset += delta;
      else page += delta;
    } else if (choice === 'diff') {
      const index = paths.length === 1 ? 0 : await ui.select({message: 'Which file?', options: [
        ...paths.map((path, i) => ({value: String(i), label: displayPath(path)})), ...options(['back', 'home', 'exit'])]});
      if (p.isCancel(index)) return 'exit';
      if (index === 'back') continue;
      if (index === 'exit' || index === 'home') return index;
      patch = (await fileDifference(note.target, note.snapshot, checkout.snapshot, paths[index])).split('\n');
      offset = 0;
    } else if (choice === 'back' && patch) patch = undefined;
    else return choice;
  }
}

async function previousVersions(history, report, ui) {
  for (;;) {
    const choice = await ui.select({message: 'Previous versions · read only', options: [
      ...history.map((item, i) => ({value: item.id, label: 'Version ' + (history.length - i) + ' · ' +
        new Date(item.created).toLocaleString() + ' · ' + (item.review ? reviewLabel(item.review) : 'Request')})),
      nav.back, nav.exit]});
    if (p.isCancel(choice) || choice === 'exit') return 'exit';
    const old = history.find(item => item.id === choice);
    if (!old) return 'back';
    const note = {...old, target: report.target};
    for (;;) {
      const result = reviewScreen(note, report);
      result.message = ['Project: ' + projectName(note.target), 'Check: ' + displayPath(note.question),
        note.expected && 'Expected: ' + displayPath(note.expected), fileScope(note),
        old.review ? reviewLabel(old.review) : 'No review recorded for this version.',
        old.review?.owner && 'Approved by ' + old.review.owner,
        old.review?.result && 'Findings: ' + displayPath(old.review.result),
        old.review?.report && 'Independent check: ' + displayPath(old.review.report)].filter(Boolean).join('\n');
      result.next = old.comparison === 'matched' ? [] : ['changes'];
      result.message = 'Previous version · read only\n' + result.message;
      const next = await resultMenu(result, ui, 'history');
      if (next === 'history') break;
      if (next !== 'changes') return next;
      const destination = await showChanges(note, report.checkout, ui, history.length - history.indexOf(old));
      if (destination !== 'back') return destination;
    }
  }
}

async function requestMenu(note, created, ui) {
  let returnToChanges = false;
  let justRecorded = false;
  for (;;) {
    const report = await projectReport(note.target);
    const diff = note.snapshot !== report.checkout.snapshot ?
      await compareFiles(note.target, note.snapshot, report.checkout.snapshot, note.files) : undefined;
    const result = reviewScreen(note, report, created, justRecorded, diff);
    const group = versions(report.requests).find(item => item.latest.id === note.id);
    if (!group) { ui.log.warn('This request changed. Reopen saved work.'); return 'home'; }
    if (group.history.length) {
      result.message = 'Version ' + (group.history.length + 1) + '\n' + result.message;
      result.next.splice(result.next.includes('home') ? result.next.indexOf('home') : result.next.length, 0, 'history');
    }
    if (diff) result.next.unshift('changes');
    let action = returnToChanges ? 'changes' : await resultMenu(result, ui, created ? 'home' : 'saved');
    returnToChanges = false;
    const viaChanges = action === 'changes';
    if (action === 'history' || action === 'changes') {
      const next = action === 'history' ? await previousVersions(group.history, {...report, target: note.target}, ui)
        : await showChanges(note, report.checkout, ui, group.history.length + 1, result.next.includes('refresh'), diff);
      if (next === 'back') continue;
      if (next !== 'refresh') return next;
      action = next;
    }
    if (action === 'refresh') {
      let files = note.files;
      let scopeSeen = false;
      let choice;
      for (;;) {
        ui.log.info(['New version · ' + projectName(note.target), 'Check: ' + displayPath(note.question),
          note.expected && 'Expected: ' + displayPath(note.expected),
          fileScope({files}) || 'Choose files or folders below if you want PCW to flag changes to specific paths.'].filter(Boolean).join('\n'));
        choice = await ui.select({message: 'Keep the previous version and save this check for the current files? No approval carries over.',
          options: [{value: 'new', label: 'Save new version'}, ...options(['scope']), nav.back, nav.cancel, nav.exit], initialValue: files || scopeSeen ? 'new' : 'scope'});
        if (choice !== 'scope') break;
        files = await chooseScope(ui, files);
        scopeSeen = true;
        if (typeof files === 'string') return files === 'exit' ? 'exit' : 'home';
      }
      if (choice === 'back') { returnToChanges = viaChanges; continue; }
      if (p.isCancel(choice)) return 'exit';
      if (choice !== 'new') return choice === 'exit' ? 'exit' : 'home';
      try {
        note = await recordReview(note, group.latest.review, {action: 'refresh', files, snapshot: report.checkout.snapshot});
      } catch {
        ui.log.warn('Project or history changed. Reopen the saved request before retrying.');
        return 'home';
      }
      created = true;
      continue;
    }
    if (!['approve', 'begin', 'submit', 'validate'].includes(action)) return action;
    const run = report.requests.find(item => item.id === note.id)?.review;
    const input = await reviewForm(action, run, note, ui);
    if (input === 'back') continue;
    if (typeof input === 'string') {
      if (action === 'approve' && input === 'cancel') ui.log.info('Nothing approved. Your saved name has not changed.');
      return input === 'exit' ? 'exit' : 'home';
    }
    try {
      await recordReview(note, run, input);
    } catch {
      ui.log.warn('Could not confirm the review step. Reopen saved work and check the files and history before retrying.');
      return 'home';
    }
    if (action === 'approve') {
      try { await rememberOwner(note.target, input.actor); } catch {
        ui.log.warn('Review approved, but your name could not be saved for next time.');
      }
    }
    justRecorded = true;
    created = false;
  }
}

async function savedWork(target, ui, io, position) {
  const {notes, warning} = await connections();
  const paths = [...new Set([process.cwd(), ...notes.map(note => note.target)])].filter(path => path !== target);
  const report = await projectReport(target);
  if (warning || report.warning || report.installation.status !== 'valid') {
    ui.log.warn(warning ?? report.warning ?? 'Check project setup before resuming work.');
    return 'home';
  }
  async function rowsFor(path, context) {
    const key = await identity(path).catch(() => null);
    if (!key || (path !== process.cwd() && notes.find(note => note.target === path)?.key !== key)) return [];
    const local = await notebook(path);
    if (!local.notes.length) return [];
    const details = context ?? await projectReport(path);
    if (details.warning) return [];
    const rows = [];
    for (const {latest, history} of versions(local.notes)) {
      const row = listing(latest, details);
      row.versions = history.length + 1;
      row.search += ' ' + history.map(item => item.id).join(' ');
      if (row.files === 'Changed' && latest.files) {
        row.impact = (await compareFiles(path, latest.snapshot, details.checkout.snapshot, latest.files)).label;
      }
      rows.push(row);
    }
    return rows;
  }
  const rows = await rowsFor(target, report);
  if (!rows.length && !paths.length) {
    ui.log.info('No saved work here yet. Prepare a review request to get started.');
    return 'home';
  }
  async function others() {
    const result = [];
    for (const path of paths) result.push(...await rowsFor(path));
    return result;
  }
  const note = await (ui.pickWork ?? pickWork)(target, rows, paths.length ? others : null, io, position);
  if (typeof note === 'string') return note;
  const fresh = (await notebook(note.target)).notes.find(item => item.id === note.id);
  if (JSON.stringify(fresh) !== JSON.stringify(note) || await identity(note.target).catch(() => null) !== note.key) {
    ui.log.warn('Saved work or project changed. Reopen the list.');
    return 'home';
  }
  const current = (await projectReport(note.target)).checkout;
  if (note.kind === 'request') return {note};
  const flags = handoffFlags(note.line);
  if (!flags) return failure('continue', 'Invalid saved handoff');
  return {...await checkRun(note.store, flags, current, true), target: note.target};
}

async function checkRun(store, flags, checkout, local = false) {
  const response = await invoke(runStatusCli, ['--store', store, ...flags]);
  if (!response.ok) return failure('continue', response.error.code);
  const {handoff, nextAction, run} = response.result;
  const held = handoff.status === 'hold';
  const changed = checkout.snapshot !== run.baselineSnapshot;
  const comparison = !checkout.snapshot ? 'Project files unavailable.' : changed ?
    'Files differ from the start of this review. Check what changed with the owner.' :
    'Files match the starting snapshot. This does not verify the review result.';
  return {level: held || changed ? 'warn' : 'info', message: [
    local && 'Local shortcut only. Verify against the original handoff before acting.',
    'Handoff: ' + handoff.status + ' · ' + run.state + (handoff.writerChecked ? '' : ' · Writer unchecked'),
    comparison, held || !changed ? nextAction : 'Do not rely on the earlier result.'].filter(Boolean).join('\n'),
    details: response.result, next: held || changed ? ['continue', 'home'] : ['home']};
}

async function perform(command, input) {
  if (command === 'request' || command === 'link') {
    const report = await projectReport(input.target, {includeEvidence: false});
    if (report.checkout.snapshot !== input.snapshot || report.warning ||
        (command === 'request' && report.installation.status !== 'valid')) {
      return {level: 'warn', message: 'Project or setup changed. Check status before saving.', details: report, next: ['status']};
    }
    try {
      const note = await remember(input.target, input.snapshot, command === 'link' ? {kind: 'project'} :
        {kind: 'request', question: input.question, expected: input.expected,
          ...(input.files && {files: input.files}), ...(input.previousId && {previousId: input.previousId})});
      if (command === 'link') return {complete: true, target: note.target, message: 'Project added.'};
      return {note, created: true};
    } catch {
      return {level: 'error', message: command === 'link' ? 'Check access to your private shortcuts.' :
        'Could not save privately. Check permissions and ensure /.pcw/local/ is ignored and untracked.', details: command === 'link' ? 'PCW_LOCAL_DIR' : '.pcw/local/', next: ['status']};
    }
  }
  if (command === 'doctor') {
    const details = await projectReport(input.target, {diagnostics: true, includeEvidence: false});
    return {message: ['Installation: ' + displayPath(process.cwd()), installationLine(details.installation),
      details.installation.advice, details.warning, 'Project: ' + displayPath(resolve(input.target)),
      'Git: ' + details.checkout.status, 'Node ' + process.version].filter(Boolean).join('\n'),
      details, next: ['home']};
  }
  if (command === 'init') {
    const response = await invoke(runInstallationCli, ['installation', 'init', '--project', '.', '--profile', 'generic-repository']);
    if (!response.ok) return failure(command, response.error.code);
    return {complete: true, message: 'Project setup complete. No review has started.'};
  }
  if (command === 'discover') {
    const response = await invoke(runDiscovery, ['--target', input.target]);
    if (!response.ok) return failure(command, response.error.code);
    const {hints} = response.result;
    return {message: [hints.length ? 'Direct dependency declarations: ' + hints.length :
      'No direct dependencies declared in the package files.',
      'This checks declarations only, not code imports or installed packages.',
      ...hints.slice(0, 5).map(item => item.name + ' · ' + item.field),
      ...(hints.some(item => item.finding === 'unmapped') ?
        ['Unmapped means no local project was matched in this check. It does not mean a package is missing.'] : []),
      ...(hints.length > 5 ? ['View details for all declarations.'] : [])].join('\n'),
      details: response.result, next: ['home']};
  }
  if (command === 'start') {
    const response = await invoke(runPcwCli, ['run', 'start', '--profile', '.pcw/profile.json', '--workflow', 'review',
      '--target', input.target, '--authority', input.authority, '--store', input.store]);
    if (!response.ok) return failure(command, response.error.code);
    const {runId, headEventDigest} = response.result;
    const line = 'pcw status --store "$RUNS" --run ' + runId + ' --expected-head ' + headEventDigest;
    let saved = false;
    try {
      await remember(input.target, response.result.baselineSnapshot ?? (await projectReport(input.target)).checkout.snapshot,
        {kind: 'run', store: resolve(input.store), line});
      saved = true;
    } catch { /* The run exists even if the private shortcut could not be saved. */ }
    return {level: saved ? 'success' : 'warn', message: 'Review run created. No tests ran.\n' +
      (saved ? 'Reopen it with Open saved work.' : 'Shortcut not saved. Do not start a second run.') +
      '\nKeep this original handoff separately:\nRun store: ' + displayPath(resolve(input.store)) + '\n' + line,
      details: response.result, next: saved ? ['saved', 'status'] : ['continue', 'help']};
  }
  const flags = handoffFlags(input.id) ?? ['--run', input.id, '--expected-head', input.head,
    ...(input.writer === '-' ? [] : ['--expected-writer', input.writer])];
  return checkRun(input.store, flags, (await projectReport(input.target)).checkout);
}

function detailLines(value, prefix = '') {
  if (value === null || typeof value !== 'object') return [prefix + ': ' + (value ?? '—')];
  return Object.entries(value).flatMap(([name, field]) => {
    const label = !prefix && name === 'snapshot' ? 'saved snapshot' :
      !prefix && name === 'current' ? 'current snapshot' :
      prefix === 'review' && name === 'owner' ? 'scope approved by' :
      prefix === 'review' && name === 'implementer' ? 'investigator' : name.replace(/([A-Z])/gu, ' $1').toLowerCase();
    return detailLines(field, prefix ? prefix + ' / ' + label : label);
  });
}

async function resultMenu(result, ui, parent) {
  ui.log[result.level ?? 'info'](result.message);
  const ids = [...new Set([...result.next.filter(id => id !== 'home'), 'details', ...(parent === 'home' ? [] : ['back']), 'home', 'exit'])];
  for (;;) {
    const choice = await ui.select({message: 'What next?', options: options(ids)});
    if (p.isCancel(choice)) return 'exit';
    if (choice === 'back') return parent;
    if (!['instructions', 'details', 'share'].includes(choice)) return choice;
    if (choice === 'details' && result.details?.printRequest) {
      const {created, printRequest, snapshot, current, review, project} = result.details;
      const historical = parent === 'history' || !current || snapshot !== current || review?.state === 'hold';
      const validity = current && snapshot !== current ? 'Historical only · current files differ from the saved snapshot.' :
        historical ? 'Historical only · not valid for current work.' : 'Files match the saved request.';
      for (;;) {
        ui.log.info([validity, 'Project: ' + project, 'Request created: ' + created, review?.updated && 'Review updated: ' + review.updated,
          review && (historical ? 'Earlier review: ' : 'Review: ') + reviewLabel(review),
          review?.owner && 'Scope approved by ' + review.owner,
          review?.implementer && 'Investigator: ' + review.implementer,
          review?.validator && 'Validator: ' + review.validator, 'Show request: ' + printRequest].filter(Boolean).join('\n'));
        const next = await ui.select({message: 'Details', options: options(['back', 'technical', 'home', 'exit'])});
        if (p.isCancel(next)) return 'exit';
        if (next === 'back') break;
        if (next !== 'technical') return next;
        const lines = detailLines(result.details).map(line => historical && /^review \/ (decision|state):/u.test(line)
          ? line + ' (historical only)' : line);
        ui.log.info([validity, ...lines, validity].join('\n'));
        const close = await ui.select({message: 'Technical record', options: options(['back', 'home', 'exit'])});
        if (close !== 'back') return p.isCancel(close) ? 'exit' : close;
      }
      continue;
    }
    ui.log.info(choice === 'instructions' ? result.instructions : choice === 'share' ? result.share : typeof result.details === 'string'
      ? result.details : detailLines(result.details).join('\n'));
    const close = await ui.select({message: choice !== 'details' ? 'Nothing was sent automatically.' : 'Details',
      options: options(['back', 'home', 'exit'])});
    if (close !== 'back') return p.isCancel(close) ? 'exit' : close;
  }
}

async function context(target) {
  const report = await projectStatus(target, true);
  const {notes, warning} = await connections();
  const paths = [...new Set(notes.map(note => note.target).filter(path => path !== process.cwd()))];
  const manifests = await Promise.all(['package.json', 'composer.json'].map(file =>
    lstat(resolve(target, file)).then(info => info.isFile(), () => false)));
  return {...report, warning: report.warning ?? warning, linked: paths.length, manifests: manifests.some(Boolean), paths, notes};
}

export async function guide(command, io, help, ui = p) {
  ui.intro('LindemannRock  /  Proof-Carrying Workflows');
  const position = {};
  let target = process.cwd();
  if (command === 'resume') command = 'saved';
  let parent = 'home';
  let first = true;
  while (command !== 'exit') {
    if (!command || command === 'home' || command === 'more' || command === 'status') {
      let report = await context(target);
      if (first && report.installation.status === 'valid' && !report.warning &&
          !report.checkout.snapshot && report.linked) {
        first = false;
        const [path] = report.paths;
        if (report.linked > 1) { command = 'switch'; continue; }
        if (await identity(path).catch(() => null) === report.notes.find(note => note.target === path).key) {
          target = path;
          report = await context(target);
        }
      }
      first = false;
      const more = command === 'more' && report.installation.status === 'valid' && !report.warning;
      parent = more ? 'more' : 'home';
      if (!more) ui.log.info(heading(target, report));
      const choices = actions(report, more);
      command = await ui.select({message: more ? 'More options for ' + projectName(target) : 'What would you like to do?',
        options: choices, initialValue: choices[0].value});
      if (p.isCancel(command)) command = 'exit';
      if (command === 'back') command = 'home';
      continue;
    }
    if (command === 'demo') {
      const choice = await shopDemo(ui.select, ui.log, first);
      command = choice === 'exit' ? 'exit' : choice === 'back' ? parent : 'home';
      continue;
    }
    if (command === 'help') {
      io.stdout.write(help);
      const choice = await ui.select({message: 'Command reference', options: options(['back', 'exit'])});
      command = p.isCancel(choice) || choice === 'exit' ? 'exit' : parent;
      continue;
    }
    if (['init', 'start', 'request', 'add'].includes(command)) {
      const report = await context(target);
      const permitted = [...actions(report), ...actions(report, true)].some(item => item.value === command);
      if (!permitted) {
        ui.log.info(report.installation.advice ?? (command === 'init' ? 'Already set up.' : 'Project changed. Check its status first.'));
        command = 'home';
        continue;
      }
    }
    const input = command === 'switch' ? await chooseProject(target, ui) :
      command === 'saved' ? await savedWork(target, ui, io, position) : await form(command === 'add' ? 'link' : command, target, ui);
    if (typeof input === 'string') {
      command = input === 'back' ? parent : input === 'exit' ? 'exit' : 'home';
      continue;
    }
    if (command === 'switch' && !input.snapshot) {
      target = input.target;
      command = 'home';
      continue;
    }
    if (command === 'switch' || command === 'add') command = 'link';
    const result = command === 'saved' ? input : await perform(command, input);
    if (result.note) {
      target = result.note.target;
      command = await requestMenu(result.note, result.created, ui);
      continue;
    }
    if (result.target) target = result.target;
    if (result.complete) {
      ui.log.success(result.message);
      command = 'home';
      continue;
    }
    command = await resultMenu(result, ui, command === 'saved' ? 'saved' : parent);
  }
  ui.outro('Session closed.');
  return 0;
}
