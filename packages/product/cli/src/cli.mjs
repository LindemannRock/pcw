#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */
import {runPcwCli} from '@lindemannrock/pcw-orchestrator/cli-api';
import {runInstallationCli} from './installation-cli.mjs';

import {help, helpFor, reference} from './help.mjs';

const argv = process.argv.slice(2);
const requested = argv[0] === 'help' ? argv.slice(1) :
  ['--help', '-h'].includes(argv.at(-1)) ? argv.slice(0, -1) : null;

if (requested) {
  const text = await helpFor(requested);
  if (text) process.stdout.write(text);
  else {
    process.stderr.write('Unknown help topic. Try pcw help all.\n');
    process.exitCode = 2;
  }
} else if (!argv.length || (argv.length === 1 && ['init', 'continue', 'resume', 'demo'].includes(argv[0]))) {
  if (process.stdin.isTTY && process.stdout.isTTY && !process.env.CI && process.env.TERM !== 'dumb') {
    const {guide} = await import('./guided.mjs');
    process.exitCode = await guide(argv[0], process, reference);
  } else if (argv[0] === 'demo') {
    const {runDemo} = await import('./demo.mjs');
    process.exitCode = runDemo([], process);
  } else if (!argv.length) {
    if (process.stdin.isTTY && process.stdout.isTTY && process.env.TERM === 'dumb') {
      process.stderr.write('This terminal reports TERM=dumb. Open an interactive terminal with arrow-key support for the menu.\n');
    }
    process.stdout.write(help);
  }
  else {
    process.stderr.write(await helpFor(argv));
    process.exitCode = 2;
  }
} else if (argv.length === 1 && ['work', 'request', 'suite', 'draft', 'installation', 'target', 'run', 'profile'].includes(argv[0])) {
  process.stderr.write(await helpFor(argv));
  process.exitCode = 2;
} else if (argv[0] === 'work') {
  const {workCli} = await import('./work.mjs');
  const {setupState} = await import('./project.mjs');
  process.exitCode = await workCli(argv.slice(1), process, setupState);
} else if (argv[0] === 'request') {
  const {requestCli} = await import('./request-cli.mjs');
  process.exitCode = await requestCli(argv.slice(1), process);
} else if (argv[0] === 'doctor' || (argv[0] === 'status' &&
    argv.slice(1).every((arg, i) => ['--json', '--details', '--target'].includes(arg) || argv[i] === '--target'))) {
  const {runProjectCli} = await import('./project.mjs');
  process.exitCode = await runProjectCli(argv, process);
} else if (argv[0] === 'draft') {
  const {runDraft} = await import('./draft.mjs');
  process.exitCode = await runDraft(argv.slice(1), process);
} else if (argv[0] === 'discover') {
  const {runDiscovery} = await import('./discover.mjs');
  process.exitCode = await runDiscovery(argv.slice(1), process);
} else if (argv[0] === 'suite') {
  const {runSuiteCli} = await import('./suite-cli.mjs');
  process.exitCode = await runSuiteCli(argv.slice(1), process);
} else if (argv[0] === 'demo') {
  const {runDemo} = await import('./demo.mjs');
  process.exitCode = runDemo(argv.slice(1), process);
} else if (argv[0] === 'status') {
  const {runStatusCli} = await import('./status-cli.mjs');
  process.exitCode = await runStatusCli(argv.slice(1), process);
} else {
  if (!argv.includes('--json') && !['installation', 'target', 'profile', 'run'].includes(argv[0])) {
    process.stderr.write('Unknown command. Try pcw help all.\n');
    process.exitCode = 2;
  } else process.exitCode = argv[0] === 'installation' ? await runInstallationCli(argv, process) : await runPcwCli(argv, process);
}
