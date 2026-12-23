/** @copyright Copyright (c) 2026 LindemannRock */
import {displayPath} from './status-cli.mjs';
import {resolve} from 'node:path';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {SuiteStoreError} from '@proof-carrying-workflows/suite-store';
import {trackSuite} from '@proof-carrying-workflows/suite-store/tracking';

const usage = `Usage: pcw suite init --store DIR --id SUITE --target ROOT
       pcw suite observe --store DIR --id SUITE --target ROOT --name TARGET --expected CHECKPOINT

Use a new external store and an explicit Git root. Preview by default.
Repeat with --apply PREVIEW_DIGEST to write. Add --json for structured output.
Save each returned checkpoint independently. Observations do not approve claims.
`;

function parse([operation, ...args]) {
  const required = ['--store', '--id', '--target'];
  if (operation === 'observe') required.push('--name', '--expected');
  else if (operation !== 'init') throw new SuiteStoreError('suite.usage');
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
    repositoryPath: resolve(flags.get('--target')), targetId: flags.get('--name'),
    expected: flags.get('--expected'), apply: flags.get('--apply')};
}

function human(result) {
  const lines = ['Suite ' + result.storeId + ': ' + result.status];
  if (result.operation === 'observe') {
    lines.push(result.targetId + ' (' + result.action + '): ' + result.from + ' -> ' + result.head,
      'Snapshot: ' + result.resultSnapshot, 'Changes: ' + result.changes.length);
    for (const change of result.changes) lines.push('  ' + change.action + ' ' + displayPath(change.path));
  } else lines.push('Create an empty private store outside the selected Git root.');
  if (result.status === 'preview') lines.push('No writes. To confirm, repeat with --apply ' + result.previewDigest);
  else lines.push('Retain this checkpoint separately: ' + result.checkpointDigest);
  return [...lines, 'No claims issued or approved.', ''].join('\n');
}

export async function runSuiteCli(argv, io) {
  if (argv.length === 1 && argv[0] === '--help') {
    io.stdout.write(usage);
    return 0;
  }
  const json = argv.includes('--json');
  try {
    const result = await trackSuite(parse(argv));
    io.stdout.write(json ? stableStringify({ok: true, result}) : human(result));
    return 0;
  } catch (error) {
    const safe = error instanceof SuiteStoreError ? error : new SuiteStoreError('suite.capture-failed', 4);
    if (json) io.stdout.write(stableStringify({ok: false, error: {code: safe.code}}));
    else io.stderr.write('pcw: ' + safe.code + '\n' + (safe.code === 'suite.usage' ? usage : ''));
    return safe.exitCode;
  }
}
