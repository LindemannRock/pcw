#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */
import {runPcwCli} from '@proof-carrying-workflows/orchestrator/cli-api';
import {runInstallationCli} from './installation-cli.mjs';

const statusHelp = `Usage: pcw status [--target DIR] [--json]   Setup, local reviews and configured suite.
       pcw status --store DIR (--run ID | --expectations FILE) [--json] [--strict]
       pcw status --store DIR --requirements FILE --approved DIGEST --expected CHECKPOINT [--json] [--strict]

  Suite options: [--live ID=DIR ...] [--package ID=DIR ...]
  --requirements FILE  Evaluate an unchanged approved list at a separately retained checkpoint.
  --approved DIGEST    Independently retained sha256: digest of the requirements file.
  --expected CHECKPOINT  Checkpoint digest saved after the last accepted operation.
  --expected-head DIGEST  Run only: compare a saved headEventDigest. Conflict exits 1.
  --expected-writer ID    With --expected-head: also compare the recorded implementer.
  --run ID             Recover a recorded run and its next action from a run store.
  --expectations FILE  Evaluate required claims in a separate v2 suite store.
                       Use a trusted checkpoint and a private expectation file.

  --live ID=DIR        Suite only. Repeat for each subject and dependency.
                       A missing, dirty, unreadable or changed tree exits 1.
  --package ID=DIR     Suite only. Repeat for each subject and local package to
                       compare direct npm and Composer declarations with scope.

Read-only. No live checkout comparison with --store unless --live is supplied. With --strict, history alone,
a non-current claim or a dependency hold returns 1. No store yet? Try pcw demo.
`;

const help = `Proof-Carrying Workflows (PCW)

Start here:
  pcw                             Guided menu in an interactive terminal.
  pcw init                        Set up a local review profile with confirmation.
  pcw status [--target DIR]       Summarize local work and any configured suite.
  pcw work --help                Recover or save private implementation progress.
  pcw request --help             Prepare, inspect or continue a local review.
  pcw continue                    Check a saved run handoff.
  pcw doctor [--target DIR]       Diagnose local installation and checkout.
  pcw resume                       Search and open local saved work.
  pcw demo [--json]                Try a shared dependency change without setup.
  pcw discover --target .          Review npm and Composer dependencies.
  pcw target --help                Check a Git checkout without a store.
  pcw profile --help               Inspect available workflows.
  pcw installation --help          Initialize or validate your project.
  pcw run --help                   Start or review authorized work.
  pcw draft --help                 Prepare review forms without approving them.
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
const topics = {
  installation: ['init --project DIR --profile generic-repository', 'validate --project DIR', 'update --project DIR --expected INSTALLATION_DIGEST'],
  profile: ['validate --profile FILE'],
  target: ['snapshot --target DIR', 'compare --target DIR --expected SNAPSHOT'],
  run: ['start --profile FILE --workflow ID --target DIR --authority FILE --store DIR',
    'begin --store DIR --run ID --implementer ID', 'submit --store DIR --run ID --implementer ID --result FILE',
    'validate --store DIR --run ID --validator ID --decision valid|invalid --report FILE',
    'show --store DIR --run ID', 'verify --store DIR --run ID', 'interrupt --store DIR --run ID --actor ID --reason REASON'],
};
const requested = argv[0] === 'help' ? argv.slice(1) :
  ['--help', '-h'].includes(argv.at(-1)) ? argv.slice(0, -1) : [];
const topic = requested.length === 1 || (requested.length === 2 && !requested[1].startsWith('-')) ? requested[0] : null;
const shortcuts = new Map([
  ['resume', 'Usage: pcw resume\nInteractive saved work for this installation. For automation: pcw status --json'],
  ['init', 'Usage: pcw init\nInteractive setup in the current project. For automation: pcw installation init --project . --profile generic-repository'],
  ['doctor', 'Usage: pcw doctor [--target DIR] [--json]\nCheck local installation and Git. No repairs or approvals.'],
  ['continue', 'Usage: pcw continue\nCheck saved run store, ID, head digest and writer. For automation: pcw status --store DIR --run ID --expected-head DIGEST [--expected-writer ID]'],
]);
if (!argv.length || (argv.length === 1 && ['init', 'continue', 'resume', 'demo'].includes(argv[0]))) {
  if (process.stdin.isTTY && process.stdout.isTTY && !process.env.CI && process.env.TERM !== 'dumb') {
    const {guide} = await import('./guided.mjs');
    process.exitCode = await guide(argv[0], process, help);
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
    process.stderr.write(shortcuts.get(argv[0]) + '\n');
    process.exitCode = 2;
  }
} else if (topic === 'work' || argv[0] === 'work') {
  const {workCli, usage} = await import('./work.mjs');
  if (topic) process.stdout.write(usage);
  else {
    const {setupState} = await import('./project.mjs');
    process.exitCode = await workCli(argv.slice(1), process, setupState);
  }
} else if (topic === 'request' || argv[0] === 'request') {
  const {requestCli, usage} = await import('./request-cli.mjs');
  if (topic) process.stdout.write(usage);
  else process.exitCode = await requestCli(argv.slice(1), process);
} else if (shortcuts.has(topic)) {
  process.stdout.write(shortcuts.get(topic) + '\n');
} else if (argv[0] === 'doctor' || (argv[0] === 'status' &&
    argv.slice(1).every((arg, i) => ['--json', '--target'].includes(arg) || argv[i] === '--target'))) {
  const {runProjectCli} = await import('./project.mjs');
  process.exitCode = await runProjectCli(argv, process);
} else if (argv.length === 1 && ['--help', '-h', 'help'].includes(argv[0])) {
  process.stdout.write(help);
} else if (Object.hasOwn(topics, topic)) {
  const lines = topics[topic].filter(line => !requested[1] || line.split(' ')[0] === requested[1]);
  if (!lines.length) {
    process.stderr.write('Unknown operation. Try pcw ' + topic + ' --help\n');
    process.exitCode = 2;
  } else {
    process.stdout.write('Usage (add --json for structured output):\n' + lines.map(line => '  pcw ' + topic + ' ' + line + '\n').join(''));
    if (topic === 'run') process.stdout.write('Use a separate run store. Start only with external authority. Validation requires a different actor. Resume with pcw status --help.\n');
  }
} else if (topic === 'draft' || argv[0] === 'draft') {
  const {runDraft, usage} = await import('./draft.mjs');
  if (topic) process.stdout.write(usage);
  else process.exitCode = await runDraft(argv.slice(1), process);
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
