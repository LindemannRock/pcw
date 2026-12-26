/** @copyright Copyright (c) 2026 LindemannRock */
import {execFile} from 'node:child_process';
import {chmod, mkdir, mkdtemp, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';

const execFileAsync = promisify(execFile);

function gitEnvironment() {
  return {
    GIT_AUTHOR_EMAIL: 'fixture@example.invalid', GIT_AUTHOR_NAME: 'PCW Fixture',
    GIT_COMMITTER_EMAIL: 'fixture@example.invalid', GIT_COMMITTER_NAME: 'PCW Fixture',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0',
    GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0', LANG: 'C', LC_ALL: 'C', PATH: process.env.PATH, TZ: 'UTC',
  };
}

async function git(path, args) {
  return execFileAsync('git', args, {cwd: path, encoding: 'utf8', env: gitEnvironment(), maxBuffer: 4 * 1024 * 1024, timeout: 15_000});
}

export async function createSyntheticCraftFixture(parent = tmpdir()) {
  const temporaryRoot = await realpath(await mkdtemp(join(parent, 'pcw-craft-evidence.')));
  try {
    const workspaceRoot = join(temporaryRoot, 'workspace');
    const repositoryPath = join(workspaceRoot, 'synthetic-plugin');
    await mkdir(join(repositoryPath, 'src'), {recursive: true});
  await mkdir(join(repositoryPath, 'tests'), {recursive: true});
  await mkdir(join(repositoryPath, 'checks'), {recursive: true});
  await mkdir(join(repositoryPath, 'scripts'), {recursive: true});
  await writeFile(join(repositoryPath, 'composer.json'), `${JSON.stringify({name: 'fixture/synthetic-plugin', type: 'craft-plugin', extra: {handle: 'synthetic-plugin'}}, null, 2)}\n`);
  await writeFile(join(repositoryPath, 'README.md'), '# Synthetic plugin\n\n## ⚠️ Pre-Release\n');
  await writeFile(join(repositoryPath, 'src/value.txt'), 'baseline\n');
  await writeFile(join(repositoryPath, 'tests/value.txt'), 'baseline test\n');
  const checkPath = join(repositoryPath, 'checks/fixture-check');
  await writeFile(checkPath, `#!${process.execPath}\nconst outcome = process.env.PCW_FIXTURE_OUTCOME ?? 'pass';\nif (outcome === 'timeout') setInterval(() => {}, 1000);\nelse if (outcome === 'overflow') process.stdout.write('x'.repeat(8192));\nelse process.exit(outcome === 'pass' ? 0 : 7);\n`);
  await chmod(checkPath, 0o755);
  const actPath = join(repositoryPath, 'scripts/act-quality-gates');
  await writeFile(actPath, `#!${process.execPath}\nprocess.exit(99);\n`);
  await chmod(actPath, 0o755);
  await git(repositoryPath, ['init', '--initial-branch', 'main']);
  await git(repositoryPath, ['add', '--', '.']);
  await git(repositoryPath, ['commit', '--no-gpg-sign', '-m', 'Seed synthetic fixture']);
    return {
      temporaryRoot, workspaceRoot, repositoryPath, pluginTarget: 'synthetic-plugin', checkPath,
      async makeAuthorizedChange() {
        await writeFile(join(repositoryPath, 'src/value.txt'), 'candidate\n');
        await writeFile(join(repositoryPath, 'tests/value.txt'), 'candidate test\n');
      },
      async cleanup() { await rm(temporaryRoot, {recursive: true, force: true}); },
    };
  } catch (error) {
    await rm(temporaryRoot, {recursive: true, force: true});
    throw error;
  }
}
