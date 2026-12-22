/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile, readdir} from 'node:fs/promises';
import path from 'node:path';

const execFileAsync = promisify(execFile);

function requiredPath(source) {
  if (typeof source.PATH !== 'string' || source.PATH.length === 0) {
    throw new Error('host PATH is required');
  }
  return source.PATH;
}

export function buildHostDockerEnvironment(source = process.env) {
  return {
    LANG: 'C',
    LC_ALL: 'C',
    PATH: requiredPath(source),
    TZ: 'UTC',
  };
}

export function buildHostGitEnvironment(source = process.env) {
  return {
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_PAGER: 'cat',
    GIT_TERMINAL_PROMPT: '0',
    LANG: 'C',
    LC_ALL: 'C',
    PATH: requiredPath(source),
    TZ: 'UTC',
  };
}

async function runFile(file, args, options = {}) {
  if (options.env === undefined) throw new Error('explicit child environment is required');
  const result = await execFileAsync(file, args, {
    cwd: options.cwd,
    encoding: options.encoding ?? 'buffer',
    env: options.env,
    maxBuffer: 32 * 1024 * 1024,
    timeout: 30_000,
    windowsHide: true,
  });
  return result.stdout;
}

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function listFiles(root) {
  const files = [];
  async function walk(directory) {
    const entries = await readdir(directory, {withFileTypes: true});
    entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    for (const entry of entries) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(target);
      else if (entry.isFile()) files.push(target);
    }
  }
  await walk(root);
  return files;
}

export async function protectedWorkflowState(workflowsRoot) {
  const roots = [
    'README.md',
    'product',
    'specifications/audit',
    'packages/core/kernel',
    'packages/runtime/git-adapter',
    'packages/runtime/composition',
    'packages/runtime/evidence',
  ];
  const hash = createHash('sha256');
  const fileDigests = [];
  for (const relative of roots) {
    const target = path.join(workflowsRoot, relative);
    const files = (await readdir(target, {withFileTypes: true}).catch(() => null))
      ? await listFiles(target)
      : [target];
    for (const file of files) {
      const name = path.relative(workflowsRoot, file).split(path.sep).join('/');
      hash.update(name, 'utf8');
      hash.update('\0');
      const contents = await readFile(file);
      fileDigests.push({digest: digest(contents), path: name});
      hash.update(contents);
      hash.update('\0');
    }
  }
  return {aggregateDigest: hash.digest('hex'), fileDigests};
}

export async function captureHostGuard({repositoryRoot, workflowsRoot}) {
  const gitEnvironment = buildHostGitEnvironment();
  const [head, status, index, workflows] = await Promise.all([
    runFile('git', ['rev-parse', 'HEAD'], {cwd: repositoryRoot, env: gitEnvironment}),
    runFile('git', ['status', '--porcelain=v1', '-z', '--untracked-files=all'], {
      cwd: repositoryRoot,
      env: gitEnvironment,
    }),
    readFile(path.join(repositoryRoot, '.git', 'index')),
    protectedWorkflowState(workflowsRoot),
  ]);
  return {
    head: head.toString('utf8').trim(),
    indexDigest: digest(index),
    protectedWorkflowState: workflows,
    statusBase64: status.toString('base64'),
    statusDigest: digest(status),
    statusLength: status.length,
  };
}

export function guardsEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

export async function dockerResidue() {
  const dockerEnvironment = buildHostDockerEnvironment();
  const [containers, volumes] = await Promise.all([
    runFile('docker', ['ps', '-aq', '--filter', 'label=pcw.audit-smoke=1'], {
      env: dockerEnvironment,
    }),
    runFile('docker', ['volume', 'ls', '-q', '--filter', 'label=pcw.audit-smoke=1'], {
      env: dockerEnvironment,
    }),
  ]);
  return {
    containers: containers.toString('utf8').trim(),
    volumes: volumes.toString('utf8').trim(),
  };
}

export {runFile};
