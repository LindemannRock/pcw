/** @copyright Copyright (c) 2026 LindemannRock */
import * as p from './terminal.mjs';
import {runPcwCli} from '@proof-carrying-workflows/orchestrator/cli-api';
import {runDiscovery} from './discover.mjs';
import {changes, explain, shopIntro} from './demo.mjs';
import {runInstallationCli} from './installation-cli.mjs';
import {installationLine, projectReport, setupState} from './project.mjs';
import {displayPath, runStatusCli} from './status-cli.mjs';

export function actions(setup) {
  const options = [
    ['demo', 'Try the demo', 'No files changed'],
    ['status', 'Check project status', 'Installation and Git'],
    ['continue', 'Continue from a handoff', 'Read-only'],
    ['discover', 'Review dependencies', 'Direct npm and Composer declarations'],
    ['doctor', 'Diagnose setup'],
    ['help', 'Command reference'],
    ['exit', 'Exit'],
  ];
  if (setup.status === 'not-initialized') options.unshift(['init', 'Set up this project', 'Generic repository']);
  if (setup.status === 'valid') {
    const demo = options.shift();
    options.splice(-1, 0, demo);
    options.splice(2, 0, ['start', 'Start an authorized review', 'Requires an approval file']);
  }
  if (setup.status === 'blocked') options.unshift(...options.splice(options.findIndex(([id]) => id === 'doctor'), 1));
  return options.map(([value, label, hint]) => ({value, label, hint}));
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
const target = field('target', 'Which Git checkout? Enter a directory', '.');
const fields = {
  status: [target], doctor: [target],
  discover: [field('target', 'Directory with package.json or composer.json', '.')],
  start: [target, field('authority', 'Approved authority file'), field('store', 'External run store directory')],
  continue: [field('store', 'Run store directory'), field('id', 'Paste the saved pcw status command or enter the run ID'),
    field('head', 'Saved head digest (sha256:…)'), field('writer', 'Saved writer ID, or - if not assigned')],
  init: [],
};

function validateInput(key, value, fallback) {
  const input = value?.trim() || fallback;
  if (['/back', '/cancel', '/exit'].includes(input)) return;
  if (!input || input.startsWith('--') || /[\p{Cc}\p{Cf}]/u.test(input)) return 'Enter a value or type /back.';
  const id = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
  if (key === 'id' && !id.test(input) && !handoffFlags(input)) return 'Use the saved pcw status line or a run ID.';
  if (key === 'head' && !/^sha256:[0-9a-f]{64}$/u.test(input)) return 'Use the full saved sha256: digest.';
  if (key === 'writer' && input !== '-' && !id.test(input)) return 'Enter the assigned writer ID or - if unassigned.';
}

async function form(command, previousTarget, ui) {
  const steps = fields[command];
  const values = {};
  if (steps.length) ui.log.info('Use plain paths. Type /back, /cancel or /exit at any prompt.');
  if (command === 'continue') ui.log.info('Read-only. Compare with the handoff saved by the previous session.');
  if (command === 'start') ui.log.info('Use a separately approved authority file. A draft is not approval.');
  let index = 0;
  while (index >= 0) {
    if (index === steps.length) {
      if (command !== 'init' && command !== 'start') return values;
      ui.log.info(command === 'init'
        ? 'Set up generic repository review here. This creates two files:\n.pcw/installation.json\n.pcw/profile.json\nNo run or review will start.'
        : ['Review: ' + displayPath(values.target), 'Authority: ' + displayPath(values.authority),
          'Run store: ' + displayPath(values.store)].join('\n'));
      const choice = await ui.select({
        message: command === 'init' ? 'Create these two files?' : 'Create this review run?',
        options: [{value: 'yes', label: command === 'init' ? 'Yes, set up this project' : 'Yes, start this review'},
          nav.back, nav.cancel, nav.exit], initialValue: 'back',
      });
      if (p.isCancel(choice)) return 'cancel';
      if (choice === 'yes') return values;
      if (choice !== 'back') return choice;
      index--;
      continue;
    }
    const {key, message, fallback} = steps[index];
    const defaultValue = values[key] ?? (key === 'target' ? previousTarget : fallback);
    const answer = await ui.text({message, placeholder: defaultValue, defaultValue,
      validate: value => validateInput(key, value, defaultValue)});
    if (p.isCancel(answer)) return 'cancel';
    const value = answer.trim() || defaultValue;
    if (value === '/back') { index--; continue; }
    if (value === '/cancel' || value === '/exit') return value.slice(1);
    values[key] = value;
    if (key === 'id' && handoffFlags(value)) return values;
    index++;
  }
  return 'back';
}

export async function shopDemo(select = p.select, log = p.log) {
  log.info('Your shop · simulated review\n\n' + shopIntro.join('\n'));
  let last;
  for (;;) {
    const path = await select({
      message: last ? 'Try another change from the original shop?' : 'What would you like to change?',
      options: [...changes.map(change => ({label: change.label, value: change.path})),
        {label: 'Finish demo · main menu', value: 'done'}, nav.back, nav.exit],
      initialValue: changes.find(change => change.path !== last).path,
    });
    if (p.isCancel(path)) return 'cancel';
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
  return {level: 'error', message: advice[command], details: code, retry: command, next: command === 'discover' || command === 'continue'
    ? [command, 'help'] : ['doctor', 'help']};
}

async function perform(command, input) {
  if (command === 'status' || command === 'doctor') {
    const details = await projectReport(input.target);
    const {checkout, installation} = details;
    const unavailable = checkout.status === 'unavailable';
    const dirty = checkout.status === 'dirty';
    const git = unavailable ? 'Cannot inspect this location. Choose a physical Git root with a commit.'
      : dirty ? 'Uncommitted changes: ' + checkout.changeCount + ' paths. Review these before recording work.'
      : 'Git checkout is clean.';
    const blocked = installation.status === 'blocked';
    const next = unavailable ? [command, 'help'] : blocked ? ['doctor', 'help']
      : installation.status !== 'valid' ? ['init', 'discover']
      : dirty ? ['status', 'discover'] : ['continue', 'start', 'discover'];
    return {level: blocked || unavailable || dirty ? 'warn' : 'info', next, details, retry: unavailable ? command : null,
      message: [installationLine(installation), installation.advice,
        command === 'doctor' && 'Node ' + process.version, displayPath(input.target) + ' · ' + git,
        'No review claims checked.'].filter(Boolean).join('\n')};
  }
  if (command === 'init') {
    const response = await invoke(runInstallationCli, ['installation', 'init', '--project', '.', '--profile', 'generic-repository']);
    if (!response.ok) return failure(command, response.error.code);
    return {level: 'success', message: 'Project setup complete. Installation verified and review profile configured.',
      details: response.result, next: ['status', 'start', 'discover']};
  }
  if (command === 'discover') {
    const response = await invoke(runDiscovery, ['--target', input.target]);
    if (!response.ok) return failure(command, response.error.code);
    const {hints} = response.result;
    return {message: ['Direct dependency declarations: ' + hints.length + '. No review scope changed.',
      ...hints.slice(0, 5).map(item => item.name + ' · ' + item.field),
      ...(hints.length > 5 ? ['View details for all declarations.'] : [])].join('\n'),
      details: response.result, next: ['status', 'discover']};
  }
  if (command === 'start') {
    const response = await invoke(runPcwCli, ['run', 'start', '--profile', '.pcw/profile.json', '--workflow', 'review',
      '--target', input.target, '--authority', input.authority, '--store', input.store]);
    if (!response.ok) return failure(command, response.error.code);
    const {runId, headEventDigest} = response.result;
    return {level: 'success', message: 'Review run created. Save the handoff in View details before switching sessions.',
      details: 'pcw status --store "$RUNS" --run ' + runId + ' --expected-head ' + headEventDigest +
        '\nRun store: ' + displayPath(input.store), next: ['details', 'status', 'help']};
  }
  const flags = handoffFlags(input.id) ?? ['--run', input.id, '--expected-head', input.head,
    ...(input.writer === '-' ? [] : ['--expected-writer', input.writer])];
  const response = await invoke(runStatusCli, ['--store', input.store, ...flags]);
  if (!response.ok) return failure(command, response.error.code);
  const {handoff, nextAction, run} = response.result;
  const held = handoff.status === 'hold';
  return {level: held ? 'warn' : 'info', message: 'Handoff: ' + handoff.status + ' · ' + run.state +
    (handoff.writerChecked ? '' : ' · Writer unchecked') + '\n' + nextAction,
    details: response.result, next: held ? ['details', 'help'] : ['status', 'details', 'help']};
}

function detailLines(value, prefix = '') {
  if (value === null || typeof value !== 'object') return [prefix + ': ' + (value ?? '—')];
  return Object.entries(value).flatMap(([name, field]) => {
    const label = name.replace(/([A-Z])/gu, ' $1').toLowerCase();
    return detailLines(field, prefix ? prefix + ' / ' + label : label);
  });
}

async function nextStep(result, ui, hasPrevious) {
  const available = actions(await setupState());
  const byId = id => available.find(item => item.value === id);
  const options = [...new Set([...result.next, 'details', ...(hasPrevious ? ['back'] : []), 'home', 'exit'])]
    .map(id => nav[id] ?? byId(id)).filter(Boolean);
  const retry = options.find(item => item.value === result.retry);
  if (retry) retry.label = retry.value === 'continue' ? 'Check another handoff' : 'Choose another directory';
  for (;;) {
    const choice = await ui.select({message: 'What would you like to do next?', options});
    if (p.isCancel(choice)) return 'home';
    if (choice !== 'details') return choice;
    ui.log.info(typeof result.details === 'string' ? result.details : detailLines(result.details).join('\n'));
    const close = await ui.select({message: 'Details', options: [nav.back, nav.home, nav.exit]});
    if (close === 'exit' || close === 'home') return close;
  }
}

export async function guide(command, io, help, ui = p) {
  ui.intro('LindemannRock  /  Proof-Carrying Workflows');
  let previousTarget = '.';
  const history = [];
  async function resume() {
    while (history.length) {
      const choice = await nextStep(history.at(-1), ui, history.length > 1);
      if (choice !== 'back') return choice;
      history.pop();
      ui.log.info('Previous result · not refreshed\n' + history.at(-1).message);
    }
    return 'home';
  }
  for (;;) {
    if (!command || command === 'home') {
      history.length = 0;
      const setup = await setupState();
      ui.log.info(displayPath(process.cwd()) + '\n' + installationLine(setup));
      if (setup.advice) ui.log.warn(setup.advice);
      command = await ui.select({message: 'What would you like to do?', options: actions(setup)});
      if (p.isCancel(command)) break;
    }
    if (command === 'exit') break;
    if (command === 'demo') {
      const choice = await shopDemo(ui.select, ui.log);
      if (choice === 'exit') break;
      command = 'home';
      continue;
    }
    if (command === 'help') {
      io.stdout.write(help);
      const choice = await ui.select({message: 'Command reference', options: [nav.back, nav.home, nav.exit]});
      command = choice === 'back' ? await resume() : choice === 'exit' ? 'exit' : 'home';
      continue;
    }
    if (command === 'init' || command === 'start') {
      const setup = await setupState();
      if (!actions(setup).some(item => item.value === command)) {
        ui.log.info(setup.advice ?? (setup.status === 'valid' ? 'Already set up.' : 'Set up this project first.'));
        command = 'home';
        continue;
      }
    }
    const input = await form(command, previousTarget, ui);
    if (input === 'exit') break;
    if (input === 'back' || input === 'cancel') {
      if (input === 'cancel') ui.log.info('Cancelled. No pending action was applied.');
      command = input === 'back' ? await resume() : 'home';
      continue;
    }
    const result = await perform(command, input);
    if (input.target && result.level !== 'error' && result.details?.checkout?.status !== 'unavailable') previousTarget = input.target;
    ui.log[result.level ?? 'info'](result.message);
    history.push(result);
    if (history.length > 10) history.shift();
    command = await resume();
  }
  ui.outro('Session closed.');
  return 0;
}
