/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {cpSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

test('Act requires local input files to be ignored and untracked before dispatch', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'pcw-act-'));
  try {
    const env = {PATH: cwd + ':/usr/bin:/bin', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1'};
    const git = (...args) => execFileSync('git', args, {cwd, env});
    git('init', '-q');
    for (const file of ['.gitignore', '.github/workflows/quality-gates.yml', 'scripts/act-quality-gates']) {
      cpSync(new URL('../../' + file, import.meta.url), join(cwd, file));
    }
    const files = ['.env', '.secrets', '.input', '.vars'];
    for (const file of files) writeFileSync(join(cwd, file), 'PCW_MARKER=harmless\n');
    writeFileSync(join(cwd, 'act'), '#!/bin/sh\nprintf "%s\\n" "$@"\nexit 73\n', {mode: 0o755});
    const run = () => spawnSync(join(cwd, 'scripts/act-quality-gates'), [], {env, encoding: 'utf8'});
    const allowed = run();
    assert.equal(allowed.status, 73, allowed.stderr);
    const args = allowed.stdout.trim().split('\n');
    assert.ok(args.includes('--use-gitignore=true'));
    for (const flag of ['--env-file', '--secret-file', '--input-file', '--var-file']) {
      assert.equal(args[args.indexOf(flag) + 1], '/dev/null');
    }
    for (const file of files) {
      git('add', '-f', '--', file);
      const rejected = run();
      assert.equal(rejected.status, 1);
      assert.ok(rejected.stderr.includes(file));
      assert.equal(rejected.stdout, '');
      git('update-index', '--force-remove', '--', file);
    }
    writeFileSync(join(cwd, '.gitignore'), '');
    assert.equal(run().status, 1);
  } finally {
    rmSync(cwd, {recursive: true, force: true});
  }
});
