/** @copyright Copyright (c) 2026 LindemannRock */
import {displayPath} from './status-cli.mjs';
import {resolve} from 'node:path';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {SuiteStoreError} from '@proof-carrying-workflows/suite-store';
import {reviewSuite, trackSuite} from '@proof-carrying-workflows/suite-store/tracking';

const usage = `Usage: pcw suite init --store DIR --id SUITE --target ROOT
       pcw suite observe --store DIR --id SUITE --target ROOT --name TARGET --expected CHECKPOINT

       pcw suite import --store DIR --id SUITE --expected CHECKPOINT --runs DIR --input MAPPING --approved DIGEST
       pcw suite claim --store DIR --id SUITE --expected CHECKPOINT --scope SCOPE --input ACCEPTANCE --approved DIGEST

Use a new external store and an explicit Git root. Preview by default.
Repeat with --apply PREVIEW_DIGEST to write. Add --json for structured output.
Save each returned checkpoint independently. Observations do not approve claims.
`;

function parse([operation, ...args]) {
  const commands = new Map([
    ['init', ['--target']], ['observe', ['--target', '--name', '--expected']],
    ['import', ['--runs', '--expected', '--input', '--approved']],
    ['claim', ['--scope', '--expected', '--input', '--approved']],
  ]);
  if (!commands.has(operation)) throw new SuiteStoreError('suite.usage');
  const required = ['--store', '--id', ...commands.get(operation)];
  const flags = new Map();
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (flags.has(key)) throw new SuiteStoreError('suite.duplicate-flag');
    if (key === '--json') flags.set(key, true);
    else {
      if (!required.includes(key) && key !== '--apply') throw new SuiteStoreError('suite.usage');
      const value = args[++i];
      if (!value || value.startsWith('--')) throw new SuiteStoreError('suite.usage');
      flags.set(key, value);
    }
  }
  if (required.some(key => !flags.has(key))) throw new SuiteStoreError('suite.usage');
  return {operation, storePath: resolve(flags.get('--store')), storeId: flags.get('--id'),
    scopePath: flags.has('--scope') ? resolve(flags.get('--scope')) : undefined,
    inputPath: flags.has('--input') ? resolve(flags.get('--input')) : undefined, approved: flags.get('--approved'),
    sourceStorePath: flags.has('--runs') ? resolve(flags.get('--runs')) : undefined,
    repositoryPath: flags.has('--target') ? resolve(flags.get('--target')) : undefined, targetId: flags.get('--name'),
    expected: flags.get('--expected'), apply: flags.get('--apply')};
}

function human(result) {
  const lines = ['Suite ' + result.storeId + ': ' + result.status];
  if (result.operation === 'observe') {
    lines.push(result.targetId + ' (' + result.action + '): ' + result.from + ' -> ' + result.head,
      'Snapshot: ' + result.resultSnapshot, 'Changes: ' + result.changes.length);
    for (const change of result.changes) lines.push('  ' + change.action + ' ' + displayPath(change.path));
  } else if (result.operation === 'import') {
    const map = result.mappingAuthority;
    lines.push('Copy run ' + map.sourceRunId + ' to ' + map.targetId + ' at ' + map.targetSnapshot,
      'Workflow: ' + result.workflowId, 'Head: ' + map.sourceHeadDigest, 'Result: ' + result.resultDigest,
      'This copies run history and artifact bytes into the suite.');
  } else if (result.operation === 'claim') {
    const {subject, workflowId, claimId, basis, dependencies} = result.claim;
    lines.push([subject.targetId, workflowId, claimId].join('/'), 'Claim digest: ' + result.claimDigest,
      'Implementer: ' + result.implementer + ' / Reviewer: ' + result.validator,
      'Run: ' + basis.supportingRun.runId, 'Authority: ' + basis.authorityDigest,
      'Acceptance: ' + result.approved);
    for (const ref of basis.evidence) lines.push(ref.id + ': ' + ref.digest);
    for (const dep of dependencies) {
      lines.push(dep.targetId + ': ' + dep.sourceSnapshot);
      for (const selector of dep.selectors) lines.push('  ' + selector.kind + ': ' + displayPath(selector.value));
    }
  } else lines.push('Create an empty private store outside the selected Git root.');
  if (result.status === 'preview') lines.push('No writes. To confirm, repeat with --apply ' + result.previewDigest);
  else lines.push('Retain this checkpoint separately: ' + result.checkpointDigest);
  return [...lines, result.operation === 'claim' ? 'External decision only. Live targets unchecked.' : 'No claims issued or approved.', ''].join('\n');
}

export async function runSuiteCli(argv, io) {
  if (argv.length === 1 && argv[0] === '--help') {
    io.stdout.write(usage);
    return 0;
  }
  const json = argv.includes('--json');
  try {
    const options = parse(argv);
    const result = await (options.inputPath ? reviewSuite(options) : trackSuite(options));
    io.stdout.write(json ? stableStringify({ok: true, result}) : human(result));
    return 0;
  } catch (error) {
    const safe = error instanceof SuiteStoreError ? error : new SuiteStoreError('suite.capture-failed', 4);
    if (json) io.stdout.write(stableStringify({ok: false, error: {code: safe.code}}));
    else io.stderr.write('pcw: ' + safe.code + '\n' + (safe.code === 'suite.usage' ? usage : ''));
    return safe.exitCode;
  }
}
