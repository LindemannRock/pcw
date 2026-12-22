#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */
import {runPcwCli} from '@proof-carrying-workflows/orchestrator/cli-api';
import {runInstallationCli} from './installation-cli.mjs';

const statusHelp = `Usage: pcw status --store DIR (--run ID | --expectations FILE) [--json] [--strict]

  --run ID             Recover a recorded run and its next action from a run store.
  --expectations FILE  Evaluate required claims in a separate v2 suite store.
                       Use a trusted checkpoint and a private expectation file.

Read-only. No live checkout is checked. With --strict, history alone or
any claim that is not current returns 1. No store yet? Try pcw demo.
`;

const help = `Proof-Carrying Workflows (PCW)

Start here:
  pcw demo [--json]                Try a shared dependency change without setup.
  pcw status --help                Continue from an existing store.

In an installed project:
  pcw installation init --project . --profile generic-repository
  pcw installation validate --project .
  pcw target snapshot --target .

Installation does not create a run or a suite store. Runs require external
authority. See the installed README for prerequisites and handoff guidance.
`;

const argv = process.argv.slice(2);
if (argv.length === 1 && ['--help', '-h', 'help'].includes(argv[0])) {
  process.stdout.write(help);
} else if (argv[0] === 'demo') {
  const {runDemo} = await import('./demo.mjs');
  process.exitCode = runDemo(argv.slice(1), process);
} else if (argv[0] === 'status' && argv.length === 2 && argv[1] === '--help') {
  process.stdout.write(statusHelp);
} else if (argv[0] === 'status') {
  const {runStatusCli} = await import('./status-cli.mjs');
  process.exitCode = await runStatusCli(argv.slice(1), process);
} else {
  process.exitCode = argv[0] === 'installation' ? await runInstallationCli(argv, process) : await runPcwCli(argv, process);
}
