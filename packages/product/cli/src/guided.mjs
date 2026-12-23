/** @copyright Copyright (c) 2026 LindemannRock */
import * as p from './terminal.mjs';
import {runPcwCli} from '@proof-carrying-workflows/orchestrator/cli-api';
import {runDiscovery} from './discover.mjs';
import {changes, explain, shopIntro} from './demo.mjs';
import {runInstallationCli} from './installation-cli.mjs';
import {installationLine, runProjectCli, setupState} from './project.mjs';
import {displayPath, runStatusCli} from './status-cli.mjs';

const cancel = new Error('cancelled');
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

async function ask(message, fallback) {
  const result = await p.text({
    message, placeholder: fallback, defaultValue: fallback,
    validate(value) {
      if (!value && fallback) return;
      if (!value?.trim() || value.trim().startsWith('--') || /[\p{Cc}\p{Cf}]/u.test(value)) return 'Enter a value or press Ctrl+C to cancel.';
    },
  });
  if (p.isCancel(result)) throw cancel;
  return result.trim();
}

async function confirm(message) {
  if (await p.confirm({message, initialValue: false}) !== true) throw cancel;
}

export async function shopDemo(select = p.select) {
  p.log.info('Your shop · simulated review\n\n' + shopIntro.join('\n'));
  let last;
  for (;;) {
    const path = await select({
      message: last ? 'Try another change from the original shop?' : 'What would you like to change?',
      options: [...changes.map(change => ({label: change.label, value: change.path})), {label: 'Finish demo', value: 'done'}],
      initialValue: changes.find(change => change.path !== last).path,
    });
    if (p.isCancel(path) || path === 'done') break;
    p.log.info('Which reviews still apply?\n\n' + explain(path));
    last = path;
  }
  p.outro('No tests ran or files changed. Run npx pcw to return to the menu.');
  return 0;
}

export async function guide(command, io, help) {
  const line = message => p.log.info(message);
  try {
    p.intro('LindemannRock  /  Proof-Carrying Workflows');
    if (command === 'demo') return shopDemo();
    line(displayPath(process.cwd()));
    if (command !== 'continue') {
      const setup = await setupState();
      line(installationLine(setup));
      if (setup.advice) line(setup.advice);
      if (!command) {
        command = await p.select({message: 'What would you like to do?', options: actions(setup)});
        if (p.isCancel(command)) throw cancel;
      }
      if (command === 'init' && setup.status !== 'not-initialized') {
        p.outro(setup.status === 'valid' ? 'Already set up. Try npx pcw status.' : 'Setup blocked. Try npx pcw doctor.');
        return setup.status === 'valid' ? 0 : 2;
      }
    }
    if (['help', 'exit'].includes(command)) p.outro(command === 'exit' ? 'No changes made.' : 'PCW');
    if (command === 'exit') return 0;
    if (command === 'demo') return shopDemo();
    if (command === 'help') {
      io.stdout.write(help);
      return 0;
    }
    line('Ctrl+C to cancel. Use plain paths, without shell quotes.');
    if (command === 'init') {
      line('Generic repository review · creates .pcw/installation.json and .pcw/profile.json here.');
      line('No work is authorized. No run or suite store will be created.');
      await confirm('Create these two files?');
      p.outro('Setting up the review profile…');
      const code = await runInstallationCli(['installation', 'init', '--project', '.', '--profile', 'generic-repository'], io);
      if (!code) io.stdout.write('Next: npx pcw status (add --target DIR for another checkout).\n');
      return code;
    }
    if (command === 'continue') {
      line('Read-only. Use the saved run ID and event digest from your previous session.');
      const store = await ask('Run store directory');
      const id = await ask('Paste the saved pcw status command or enter the run ID');
      let flags = handoffFlags(id);
      if (!flags) {
        if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(id)) {
          p.cancel('Expected the saved command printed by pcw status, or a single run ID.');
          return 2;
        }
        const head = await ask('Saved head digest (sha256:…)');
        const writer = await ask('Saved writer ID, or - if not assigned');
        flags = ['--run', id, '--expected-head', head, ...(writer === '-' ? [] : ['--expected-writer', writer])];
      }
      p.outro('Checking the saved handoff…');
      return runStatusCli(['--store', store, ...flags], io);
    }
    const target = await ask('Project directory to inspect', '.');
    if (command !== 'start') p.outro('Checking project…');
    if (command === 'discover') return runDiscovery(['--target', target], io);
    if (command === 'start') {
      line('Requires an externally approved review of this exact checkout. A draft is not approval.');
      const authority = await ask('Approved authority file');
      const store = await ask('External run store directory');
      line('Start review of ' + displayPath(target) + ' using ' + displayPath(authority) + ' in ' + displayPath(store));
      await confirm('Create this review run?');
      p.outro('Checking authority and starting the run…');
      return runPcwCli(['run', 'start', '--profile', '.pcw/profile.json', '--workflow', 'review',
        '--target', target, '--authority', authority, '--store', store], io);
    }
    return runProjectCli([command, '--target', target], io);
  } catch (error) {
    if (error !== cancel) throw error;
    p.cancel('Cancelled. No action taken.');
    return 1;
  }
}
