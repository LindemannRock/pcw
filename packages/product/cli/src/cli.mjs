#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */
import {runPcwCli} from '@proof-carrying-workflows/orchestrator/cli-api';
import {runInstallationCli} from './installation-cli.mjs';

const statusHelp = `Usage: pcw status --store DIR (--run ID | --expectations FILE) [--json] [--strict]
       pcw status --store DIR --requirements FILE --approved DIGEST --expected CHECKPOINT [--json] [--strict]

  --requirements FILE  Evaluate an unchanged approved list at a separately retained checkpoint.
  --approved DIGEST    Independently retained sha256: digest of the requirements file.
  --expected CHECKPOINT  Checkpoint digest saved after the last accepted operation.
  --expected-head DIGEST  Run only: compare a saved headEventDigest. Conflict exits 1.
  --expected-writer ID    With --expected-head: also compare the recorded implementer.
  --run ID             Recover a recorded run and its next action from a run store.
  --expectations FILE  Evaluate required claims in a separate v2 suite store.
                       Use a trusted checkpoint and a private expectation file.

  --package ID=DIR     Suite only. Repeat for each subject and local package to
                       compare direct npm and Composer declarations with scope.

Read-only. No live checkout freshness check. With --strict, history alone,
a non-current claim or a dependency hold returns 1. No store yet? Try pcw demo.
`;

const help = `Proof-Carrying Workflows (PCW)

Start here:
  pcw demo [--json]                Try a shared dependency change without setup.
  pcw discover --target .          Review npm and Composer dependencies.
  pcw suite --help                 Preview setup and record committed changes.
  pcw status --help                Continue from an existing store.

In an installed project:
  pcw installation init --project . --profile generic-repository
  pcw installation validate --project .
  pcw target snapshot --target .
  pcw target compare --target . --expected SNAPSHOT

Installation does not create a run or a suite store. Runs require external
authority. See the installed README for prerequisites and handoff guidance.
`;

const argv = process.argv.slice(2);
const topic = argv.length !== 2 ? null :
  argv[0] === 'help' ? argv[1] : ['--help', '-h'].includes(argv[1]) ? argv[0] : null;
if (!argv.length || (argv.length === 1 && ['--help', '-h', 'help'].includes(argv[0]))) {
  process.stdout.write(help);
} else if (topic === 'discover' || argv[0] === 'discover') {
  const {runDiscovery} = await import('./discover.mjs');
  process.exitCode = await runDiscovery(topic === 'discover' ? ['--help'] : argv.slice(1), process);
} else if (topic === 'suite' || argv[0] === 'suite') {
  const {runSuiteCli} = await import('./suite-cli.mjs');
  process.exitCode = await runSuiteCli(topic === 'suite' ? ['--help'] : argv.slice(1), process);
} else if (topic === 'demo') {
  process.stdout.write('Usage: pcw demo [--json]\nTry selective invalidation with synthetic data. No project required.\n');
} else if (argv[0] === 'demo') {
  const {runDemo} = await import('./demo.mjs');
  process.exitCode = runDemo(argv.slice(1), process);
} else if (topic === 'status') {
  process.stdout.write(statusHelp);
} else if (argv[0] === 'status') {
  const {runStatusCli} = await import('./status-cli.mjs');
  process.exitCode = await runStatusCli(argv.slice(1), process);
} else {
  process.exitCode = argv[0] === 'installation' ? await runInstallationCli(argv, process) : await runPcwCli(argv, process);
}
