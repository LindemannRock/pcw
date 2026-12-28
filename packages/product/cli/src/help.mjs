/** @copyright Copyright (c) 2026 LindemannRock */
const statusHelp = `Usage: pcw status [--target DIR] [--details | --json]

Which reviews still apply to this checkout? This check is read-only.

  --target DIR   Check another project from this installation.
  --details      List every connected certificate.
  --json         Return structured results for agents and scripts.

Each certificate covers one review and its declared inputs.
  Matched        Those inputs still match.
  Recheck        A recorded change affected a reviewed input.
  On hold        Resolve a blocker before relying on this review.
  Unchecked      The live comparison is missing.

For review stores, live mappings and strict checks: pcw help status advanced
`;

const advanced = `PCW status — advanced checks

Use a suite store for a set of required reviews. Choose one input format.
  pcw status --store DIR --expectations FILE
  pcw status --store DIR --requirements FILE --approved DIGEST --expected CHECKPOINT

  --expectations FILE   Private list of reviews tied to a trusted checkpoint.
  --requirements FILE   Approved review list reusable across checkpoints.
  --approved DIGEST     Independently retained SHA-256 of that list.
  --expected CHECKPOINT Independently saved checkpoint digest.
  --live ID=DIR         Repeat for every project and dependency checkout.
  --package ID=DIR      Compare direct npm or Composer declarations with scope.
  --details             Include paths, evidence references and checkpoints.

Use a run store for a single handoff.
  pcw status --store DIR --run ID [--expected-head DIGEST [--expected-writer ID]]

  --expected-head DIGEST  Compare the saved headEventDigest.
  --expected-writer ID    With --expected-head, compare the implementer too.

Options for both modes
  --json                Return structured output. Omit --details.
  --strict              Exit 1 unless required reviews are current and unblocked.

Both modes are read-only.
No live checkout comparison occurs without --live. A live hold or handoff
conflict exits 1. With --strict, run history alone, a non-current review or a
dependency hold also exits 1. A current suite can pass --strict without live
checks. Confirm the intended revision and installed dependencies separately.
`;

const overview = `Proof-Carrying Workflows (PCW)

Which reviews still apply after a change?

  pcw status             Check this project and any connected certificates.
  pcw demo               See which reviews a shared change affects.
  pcw init               Initialize an installed project.
  pcw doctor             Diagnose installation and Git problems.

Run pcw for the guided menu. Use pcw status --json for automation.
`;

export const help = overview + 'Try pcw help status for the status labels or pcw help all for every command.\n';

export const reference = `${overview}
Review history
  pcw resume             Browse saved reviews in a terminal.
  pcw request            Prepare or update a local review.
  pcw work               Save or recover private implementation notes.
  pcw continue           Check a saved run handoff in a terminal.

Verification and maintenance
  pcw suite              Preview or record observations and reviewed claims.
  pcw discover           Inspect npm and Composer dependencies.
  pcw target             Compare a Git checkout with a snapshot.
  pcw run                Manage an externally authorized run.
  pcw draft              Prepare forms for independent approval.
  pcw profile            Validate a workflow profile.
  pcw installation       Initialize, validate or update an installation.

Use pcw help COMMAND for usage. For stored reviews see pcw help status advanced.
`;

const topics = {
  installation: ['init --project DIR --profile generic-repository', 'validate --project DIR', 'update --project DIR --expected INSTALLATION_DIGEST'],
  profile: ['validate --profile FILE'],
  target: ['snapshot --target DIR', 'compare --target DIR --expected SNAPSHOT'],
  run: ['start --profile FILE --workflow ID --target DIR --authority FILE --store DIR',
    'begin --store DIR --run ID --implementer ID', 'submit --store DIR --run ID --implementer ID --result FILE',
    'validate --store DIR --run ID --validator ID --decision valid|invalid --report FILE',
    'show --store DIR --run ID', 'verify --store DIR --run ID', 'interrupt --store DIR --run ID --actor ID --reason REASON'],
};

const shortcuts = {
  init: 'Usage: pcw init\nSet up an installed project interactively. Preview the files before confirming.\nFor scripts see pcw help installation init.',
  resume: 'Usage: pcw resume\nBrowse local review requests and saved handoffs in a terminal.\nFor scripts use pcw status --json.',
  continue: 'Usage: pcw continue\nVerify a saved run handoff in a terminal without advancing it.\nFor scripts see pcw help status advanced.',
  doctor: 'Usage: pcw doctor [--target DIR] [--json]\nCheck the installation and Git without making repairs. Use pcw status for reviews.',
  demo: 'Usage: pcw demo [--json]\nSee which shop reviews need another check after a change. No setup required.\nThe JSON example follows one consumer. The interactive example shows three reviews.',
};

const purpose = {
  installation: 'Manage the local installation. Use pcw init for guided setup.',
  profile: 'Check a workflow profile before using it for a review.',
  target: 'Compare Git snapshots. This does not check review certificates.',
  run: 'Inspect or advance a separately authorized review. Use a separate store.\nValidation requires a different actor. For handoffs see pcw help status advanced.',
};

const guides = {
  work: ['Private implementation notes', 'These notes record progress and grant no approval.', () => import('./work.mjs')],
  request: ['Local review requests', 'Find IDs with pcw status. Only record authorized decisions.', () => import('./request-cli.mjs')],
  suite: ['Maintain a set of required reviews', 'Preview first. Only --apply writes a change.', () => import('./suite-cli.mjs')],
  draft: ['Prepare review forms', 'Forms are private drafts. They do not grant approval.', () => import('./draft.mjs')],
};

export async function helpFor(args) {
  if (!args.length) return help;
  if (args.length > 2) return null;
  const [topic, action] = args;
  if (topic === 'all' && action === undefined) return reference;
  if (topic === 'status') return action === 'advanced' ? advanced : action === undefined ? statusHelp : null;
  if (Object.hasOwn(shortcuts, topic) && action === undefined) return shortcuts[topic] + '\n';
  if (topic === 'discover' && action === undefined) return (await import('./discover.mjs')).usage;
  if (Object.hasOwn(topics, topic)) {
    const lines = topics[topic].filter(line => action === undefined || line.split(' ')[0] === action);
    if (!lines.length) return null;
    return purpose[topic] + '\n\n' + lines.map(line => '  pcw ' + topic + ' ' + line).join('\n') +
      '\n\nAdd --json for structured output.\n';
  }
  if (!Object.hasOwn(guides, topic)) return null;
  const [title, note, load] = guides[topic];
  const {usage} = await load();
  const commands = [...usage.matchAll(/^(?:Usage: | +)pcw \w+ ([a-z|]+)/gmu)].flatMap(match => match[1].split('|'));
  if (action === 'advanced' || commands.includes(action)) return usage;
  if (action !== undefined) return null;
  return title + '\n\n' + commands.map(name => '  pcw ' + topic + ' ' + name).join('\n') +
    '\n\n' + note + '\nFor syntax and required inputs use pcw help ' + topic + ' advanced.\n';
}
