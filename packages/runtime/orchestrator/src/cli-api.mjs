/** @copyright Copyright (c) 2026 LindemannRock */
import {resolve} from 'node:path';

import {stableStringify} from '@proof-carrying-workflows/kernel';

import {computeProfileDigest, validateProfile} from './contracts.mjs';
import {asOrchestratorError, OrchestratorError} from './errors.mjs';
import {readJsonFile, readSafeFile} from './files.mjs';

const COMMANDS = new Map([
  ['profile validate', {required: ['profile']}],
  ['target compare', {required: ['target', 'expected']}],
  ['target snapshot', {required: ['target']}],
  ['run start', {required: ['profile', 'workflow', 'target', 'authority', 'store']}],
  ['run begin', {required: ['store', 'run', 'implementer']}],
  ['run submit', {required: ['store', 'run', 'implementer', 'result']}],
  ['run validate', {required: ['store', 'run', 'validator', 'decision', 'report']}],
  ['run interrupt', {required: ['store', 'run', 'actor', 'reason']}],
  ['run show', {required: ['store', 'run']}],
  ['run verify', {required: ['store', 'run']}],
]);

function parse(argv) {
  if (argv.length < 2 || argv[0].startsWith('-') || argv[1].startsWith('-')) throw new OrchestratorError('cli.command');
  const command = `${argv[0]} ${argv[1]}`;
  const definition = COMMANDS.get(command);
  if (definition === undefined) throw new OrchestratorError('cli.command');
  const flags = {};
  for (let index = 2; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--json') {
      if (flags.json === true) throw new OrchestratorError('cli.flag-duplicate');
      flags.json = true;
      continue;
    }
    if (!/^--[a-z][a-z-]*$/u.test(token)) throw new OrchestratorError('cli.flag');
    const name = token.slice(2);
    if (!definition.required.includes(name)) throw new OrchestratorError('cli.flag-unknown');
    if (Object.hasOwn(flags, name)) throw new OrchestratorError('cli.flag-duplicate');
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new OrchestratorError('cli.flag-value');
    flags[name] = value;
    index += 1;
  }
  for (const name of definition.required) if (!Object.hasOwn(flags, name)) throw new OrchestratorError('cli.flag-required');
  return {command, flags};
}

function publicSummary(summary) {
  return {
    authorityId: summary.authorityId,
    baselineSnapshot: summary.baselineSnapshot,
    decision: summary.decision,
    eventCount: summary.eventCount,
    headEventDigest: summary.headEventDigest,
    profileId: summary.profileId,
    resultDigest: summary.resultDigest,
    runId: summary.runId,
    state: summary.state,
    workflowId: summary.workflowId,
  };
}

function human(command, value) {
  if (command === 'profile validate') return `Profile valid: ${value.id}\nDigest: ${value.digest}\nWorkflows: ${value.workflows.join(', ')}\n`;
  if (command === 'target compare') {
    return 'Expected: ' + value.expected + '\n' + human('target snapshot', value) +
      'Comparison: ' + (value.matches ? 'matches' : 'differs') + '. No claims verified.\n';
  }
  if (command === 'target snapshot') return `Snapshot: ${value.snapshot}\nBaseline: ${value.baselineSnapshot}\nChanges: ${value.changeCount}\n`;
  const decision = value.decision === null ? '' : `\nDecision: ${value.decision}`;
  return `Run: ${value.runId}\nState: ${value.state}\nWorkflow: ${value.workflowId}\nEvents: ${value.eventCount}${decision}\nHead: ${value.headEventDigest}\n`;
}

export async function inspectProfile(path) {
  const profile = validateProfile(await readJsonFile(resolve(path), 'profile.file-invalid'));
  return {id: profile.id, digest: computeProfileDigest(profile), workflows: profile.workflows.map(({id}) => id)};
}

async function execute(command, flags) {
  if (command === 'profile validate') return inspectProfile(flags.profile);
  if (command === 'target snapshot' || command === 'target compare') {
    const repositoryPath = resolve(flags.target);
    if (command === 'target compare') {
      if (!/^(?:git-tree:sha1:[0-9a-f]{40}|git-(?:tree|worktree):sha256:[0-9a-f]{64})$/u.test(flags.expected)) {
        throw new OrchestratorError('target.expected-invalid');
      }
    }
    const {captureGitWorktreeTransition, captureGitWorktreeRoot, GitAdapterError} = await import('@proof-carrying-workflows/git-adapter');
    let capture;
    try {
      capture = command === 'target compare'
        ? await captureGitWorktreeRoot(repositoryPath)
        : await captureGitWorktreeTransition({repositoryPath, baselineRevision: 'HEAD'});
    } catch (error) {
      if (command === 'target compare' && error instanceof GitAdapterError) throw new OrchestratorError(error.code);
      throw error;
    }
    const observation = {
      baselineSnapshot: capture.repositoryState.baselineSnapshot,
      changeCount: capture.changeSet.changes.length,
      snapshot: capture.repositoryState.resultSnapshot,
    };
    if (command === 'target snapshot') return observation;
    return {...observation, expected: flags.expected, matches: observation.snapshot === flags.expected};
  }
  const common = {storePath: resolve(flags.store), runId: flags.run};
  if (command === 'run start') {
    const {startRun} = await import('./lifecycle.mjs');
    return publicSummary(await startRun({
      profile: await readJsonFile(resolve(flags.profile), 'profile.file-invalid'),
      workflowId: flags.workflow,
      targetPath: resolve(flags.target),
      authority: await readJsonFile(resolve(flags.authority), 'authority.file-invalid'),
      storePath: resolve(flags.store),
    }));
  }
  if (command === 'run show' || command === 'run verify') {
    const {inspectRun, verifyStoredRun} = await import('./inspection.mjs');
    return publicSummary(await (command === 'run show' ? inspectRun(common) : verifyStoredRun(common)));
  }
  const {beginRun, interruptRun, submitRun, validateRun} = await import('./lifecycle.mjs');
  if (command === 'run begin') return publicSummary(await beginRun({...common, implementer: flags.implementer}));
  if (command === 'run submit') return publicSummary(await submitRun({...common, implementer: flags.implementer, resultBytes: await readSafeFile(resolve(flags.result), 'run.result-file-invalid')}));
  if (command === 'run validate') return publicSummary(await validateRun({...common, validator: flags.validator, decision: flags.decision, reportBytes: await readSafeFile(resolve(flags.report), 'run.report-file-invalid')}));
  return publicSummary(await interruptRun({...common, actorId: flags.actor, reason: flags.reason}));
}

export async function runPcwCli(argv, io) {
  if (!Array.isArray(argv) || io === null || typeof io !== 'object' || typeof io.stdout?.write !== 'function' || typeof io.stderr?.write !== 'function') {
    throw new OrchestratorError('cli.invocation');
  }
  let json = argv.includes('--json');
  try {
    const parsed = parse(argv);
    json = parsed.flags.json === true;
    const result = await execute(parsed.command, parsed.flags);
    io.stdout.write(json ? stableStringify({ok: true, result}) : human(parsed.command, result));
    return parsed.command === 'target compare' && !result.matches ? 1 : 0;
  } catch (error) {
    const safe = asOrchestratorError(error);
    if (json) io.stdout.write(stableStringify({error: {code: safe.code}, ok: false}));
    else io.stderr.write(`pcw: ${safe.code}\n`);
    return safe.exitCode;
  }
}
