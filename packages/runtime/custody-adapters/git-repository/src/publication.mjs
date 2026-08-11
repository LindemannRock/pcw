import {execFile} from 'node:child_process';
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  rmdir,
  writeFile,
} from 'node:fs/promises';
import {isAbsolute, join, resolve, sep} from 'node:path';
import {promisify} from 'node:util';

import {stableStringify} from '@proof-carrying-workflows/kernel';
import {
  canonicalSuiteAnchorPublication,
  computeSuiteAnchorPublicationDigest,
} from '@proof-carrying-workflows/suite-anchor-custody/contracts';
import {verifySuiteAnchorPublication} from '@proof-carrying-workflows/suite-anchor-custody/verification';

import {canonicalGitRepositoryPublicationReceipt} from './contracts.mjs';
import {
  BRANCH,
  DIGEST_PATTERN,
  HEAD_PATTERN,
  PROVIDER_KIND,
  PROVIDER_SCOPE,
  REF,
  VERSION,
} from './constants.mjs';
import {asGitRepositoryCustodyError, GitRepositoryCustodyError} from './errors.mjs';

const execFileAsync = promisify(execFile);
const NULL_DEVICE = '/dev/null';
const MAX_OUTPUT = 4 * 1024 * 1024;
const MAX_ADMIN_ENTRIES = 100_000;

function requireValue(condition, code = 'git-custody.input-invalid') {
  if (!condition) throw new GitRepositoryCustodyError(code);
}

function exactRecord(value, fields) {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value));
  const actual = Object.keys(value).sort();
  const expected = [...fields].sort();
  requireValue(actual.length === expected.length && actual.every((field, index) => field === expected[index]));
}

function controlledEnvironment() {
  return {
    LANG: 'C',
    LC_ALL: 'C',
    GIT_CONFIG_GLOBAL: NULL_DEVICE,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_SYSTEM: NULL_DEVICE,
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_PAGER: 'cat',
    PAGER: 'cat',
    GIT_AUTHOR_NAME: 'Proof Carrying Workflows',
    GIT_AUTHOR_EMAIL: 'pcw.invalid@example.invalid',
    GIT_COMMITTER_NAME: 'Proof Carrying Workflows',
    GIT_COMMITTER_EMAIL: 'pcw.invalid@example.invalid',
    GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z',
    GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
  };
}

function gitArguments(argumentsList) {
  return [
    '-c', 'core.hooksPath=/dev/null',
    '-c', 'commit.gpgSign=false',
    '-c', 'tag.gpgSign=false',
    '-c', 'protocol.file.allow=always',
    '-c', 'diff.external=',
    ...argumentsList,
  ];
}

async function defaultExecuteGit({gitExecutable, argumentsList}) {
  try {
    const result = await execFileAsync(gitExecutable, argumentsList, {
      encoding: 'buffer',
      env: controlledEnvironment(),
      maxBuffer: MAX_OUTPUT,
      timeout: 30_000,
      windowsHide: true,
    });
    return {code: 0, stdout: Buffer.from(result.stdout), stderr: Buffer.from(result.stderr)};
  } catch (error) {
    return {
      code: Number.isSafeInteger(error?.code) ? error.code : 127,
      stdout: Buffer.isBuffer(error?.stdout) ? Buffer.from(error.stdout) : Buffer.alloc(0),
      stderr: Buffer.isBuffer(error?.stderr) ? Buffer.from(error.stderr) : Buffer.alloc(0),
    };
  }
}

async function execute(context, argumentsList) {
  let result;
  try {
    result = await context.executeGit({
      gitExecutable: context.gitExecutable,
      argumentsList: gitArguments(argumentsList),
      environment: Object.freeze({...controlledEnvironment()}),
    });
  } catch {
    return {code: 127, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0)};
  }
  if (
    result === null || typeof result !== 'object' || Array.isArray(result) ||
    !Number.isSafeInteger(result.code) || result.code < 0 ||
    !(result.stdout instanceof Uint8Array) || !(result.stderr instanceof Uint8Array)
  ) {
    return {code: 127, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0)};
  }
  if (result.stdout.byteLength > MAX_OUTPUT || result.stderr.byteLength > MAX_OUTPUT) {
    return {code: 127, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0)};
  }
  return {code: result.code, stdout: Buffer.from(result.stdout), stderr: Buffer.from(result.stderr)};
}

function cleanLine(buffer) {
  const value = buffer.toString('utf8').trim();
  return value;
}

async function canonicalExistingPath(path, code) {
  requireValue(typeof path === 'string' && isAbsolute(path) && resolve(path) === path, code);
  let canonical;
  try {
    canonical = await realpath(path);
  } catch {
    throw new GitRepositoryCustodyError(code);
  }
  requireValue(canonical === path, code);
  return canonical;
}

function pathsOverlap(left, right) {
  return left === right || left.startsWith(`${right}${sep}`) || right.startsWith(`${left}${sep}`);
}

async function regularOrMissing(path) {
  try {
    const stat = await lstat(path);
    return stat.isFile() ? 'regular' : 'unsafe';
  } catch (error) {
    return error?.code === 'ENOENT' ? 'missing' : 'unsafe';
  }
}

async function directoryOrMissing(path) {
  try {
    const stat = await lstat(path);
    return stat.isDirectory() ? 'directory' : 'unsafe';
  } catch (error) {
    return error?.code === 'ENOENT' ? 'missing' : 'unsafe';
  }
}

async function safeAdminTree(path, counter) {
  let stat;
  try {
    stat = await lstat(path);
  } catch {
    return false;
  }
  if (!stat.isDirectory()) return false;
  let entries;
  try {
    entries = await readdir(path);
  } catch {
    return false;
  }
  for (const name of entries) {
    counter.count += 1;
    if (counter.count > MAX_ADMIN_ENTRIES || name.endsWith('.lock')) return false;
    const child = join(path, name);
    let childStat;
    try {
      childStat = await lstat(child);
    } catch {
      return false;
    }
    if (childStat.isDirectory()) {
      if (!await safeAdminTree(child, counter)) return false;
    } else if (!childStat.isFile()) {
      return false;
    }
  }
  return true;
}

async function requiredAdminDirectory(path) {
  return await directoryOrMissing(path) === 'directory';
}

async function requiredAdminFile(path) {
  return await regularOrMissing(path) === 'regular';
}

async function optionalAdminFile(path) {
  const state = await regularOrMissing(path);
  return state === 'regular' || state === 'missing';
}

async function missingAdminEntry(path) {
  return await regularOrMissing(path) === 'missing' && await directoryOrMissing(path) === 'missing';
}

async function safeGitAdminState(repository, bare) {
  const admin = bare ? repository : join(repository, '.git');
  const requiredDirectories = [
    admin,
    join(admin, 'objects'),
    join(admin, 'objects', 'info'),
    join(admin, 'objects', 'pack'),
    join(admin, 'refs'),
    join(admin, 'refs', 'heads'),
    join(admin, 'refs', 'tags'),
    join(admin, 'hooks'),
    join(admin, 'info'),
  ];
  for (const path of requiredDirectories) {
    if (!await requiredAdminDirectory(path)) return false;
  }
  for (const path of [join(admin, 'HEAD'), join(admin, 'config')]) {
    if (!await requiredAdminFile(path)) return false;
  }
  for (const path of [
    join(admin, 'description'),
    join(admin, 'packed-refs'),
    join(admin, 'shallow'),
    join(admin, 'FETCH_HEAD'),
    join(admin, 'ORIG_HEAD'),
    join(admin, 'COMMIT_EDITMSG'),
  ]) {
    if (!await optionalAdminFile(path)) return false;
  }
  const indexState = await regularOrMissing(join(admin, 'index'));
  if (bare ? indexState !== 'missing' : !['regular', 'missing'].includes(indexState)) return false;
  for (const path of [
    join(admin, 'commondir'),
    join(admin, 'gitdir'),
    join(admin, 'worktrees'),
    join(admin, 'modules'),
  ]) {
    if (!await missingAdminEntry(path)) return false;
  }
  const counter = {count: 0};
  for (const path of [
    join(admin, 'objects'),
    join(admin, 'refs'),
    join(admin, 'hooks'),
    join(admin, 'info'),
  ]) {
    if (!await safeAdminTree(path, counter)) return false;
  }
  const logsState = await directoryOrMissing(join(admin, 'logs'));
  if (logsState === 'unsafe') return false;
  if (logsState === 'directory' && !await safeAdminTree(join(admin, 'logs'), counter)) return false;
  return true;
}

async function requireSafeAdminPair(repository, remote) {
  requireValue(
    await safeGitAdminState(repository, false) && await safeGitAdminState(remote, true),
    'git-custody.repository-unsafe',
  );
}

async function resolveHead(context, repository, bare) {
  const prefix = bare ? ['--git-dir', repository] : ['-C', repository];
  const result = await execute(context, [...prefix, 'rev-parse', '--verify', REF]);
  if (result.code !== 0) {
    const missing = await execute(context, [...prefix, 'show-ref', '--verify', '--quiet', REF]);
    return missing.code === 1 ? {available: true, head: null} : {available: false, head: null};
  }
  const head = cleanLine(result.stdout);
  return HEAD_PATTERN.test(head) ? {available: true, head} : {available: false, head: null};
}

async function showFile(context, repository, bare, head, path) {
  const prefix = bare ? ['--git-dir', repository] : ['-C', repository];
  const result = await execute(context, [...prefix, 'show', `${head}:${path}`]);
  return result.code === 0 ? result.stdout : null;
}

function publicationPaths(publication, publicationDigest) {
  const sequence = String(publication.sequence).padStart(16, '0');
  const digest = publicationDigest.slice('sha256:'.length);
  return {
    directory: 'publications',
    publication: `publications/${sequence}-${digest}.json`,
    head: 'publication-head.json',
  };
}

function receipt({outcome, publicationDigest, expectedProviderHead, observedProviderHead, publishedProviderHead = null, recovery = 'none'}) {
  return canonicalGitRepositoryPublicationReceipt({
    version: VERSION,
    outcome,
    publicationDigest,
    providerKind: PROVIDER_KIND,
    providerScope: PROVIDER_SCOPE,
    expectedProviderHead,
    observedProviderHead,
    publishedProviderHead,
    recovery,
    remoteDurability: 'not-asserted',
    rollbackResistance: 'not-asserted',
  });
}

async function exactCommittedPublication(context, repository, bare, head, paths, publicationBytes, headBytes) {
  const storedPublication = await showFile(context, repository, bare, head, paths.publication);
  const storedHead = await showFile(context, repository, bare, head, paths.head);
  return storedPublication !== null && storedHead !== null &&
    storedPublication.equals(publicationBytes) && storedHead.equals(headBytes);
}

function parseHeadRecord(bytes) {
  try {
    const value = JSON.parse(bytes.toString('utf8'));
    exactRecord(value, ['version', 'publicationDigest', 'sequence']);
    requireValue(
      value.version === VERSION && typeof value.publicationDigest === 'string' &&
      DIGEST_PATTERN.test(value.publicationDigest) &&
      Number.isSafeInteger(value.sequence) && value.sequence > 0,
    );
    return value;
  } catch {
    return null;
  }
}

async function predecessorMatches(context, repository, bare, head, publication) {
  if (publication.sequence === 1) {
    return head === null && publication.previousPublicationDigest === null;
  }
  if (head === null || publication.previousPublicationDigest === null) return false;
  const bytes = await showFile(context, repository, bare, head, 'publication-head.json');
  if (bytes === null) return false;
  const value = parseHeadRecord(bytes);
  if (value === null || value.sequence !== publication.sequence - 1 ||
    value.publicationDigest !== publication.previousPublicationDigest) return false;
  const predecessorPath = `publications/${String(value.sequence).padStart(16, '0')}-${value.publicationDigest.slice('sha256:'.length)}.json`;
  const predecessorBytes = await showFile(context, repository, bare, head, predecessorPath);
  if (predecessorBytes === null) return false;
  try {
    const predecessor = canonicalSuiteAnchorPublication(JSON.parse(predecessorBytes.toString('utf8')));
    if (!predecessorBytes.equals(Buffer.from(`${stableStringify(predecessor)}\n`, 'utf8')) ||
      computeSuiteAnchorPublicationDigest(predecessor) !== value.publicationDigest ||
      stableStringify(predecessor.store) !== stableStringify(publication.store)) return false;
    const previousCount = predecessor.checkpoint.value.ledger.eventCount;
    const currentCount = publication.checkpoint.value.ledger.eventCount;
    return currentCount > previousCount ||
      (currentCount === previousCount && predecessor.checkpoint.digest === publication.checkpoint.digest);
  } catch {
    return false;
  }
}

async function currentCommitMatches(context, repository, bare, head, expectedParent, publication, paths, publicationBytes, headBytes) {
  if (head === null || !await exactCommittedPublication(
    context,
    repository,
    bare,
    head,
    paths,
    publicationBytes,
    headBytes,
  )) return false;
  const parent = await parentOf(context, repository, head, bare);
  if (!parent.available || parent.parent !== expectedParent) return false;
  return predecessorMatches(context, repository, bare, parent.parent, publication);
}

async function parentOf(context, repository, head, bare = false) {
  const prefix = bare ? ['--git-dir', repository] : ['-C', repository];
  const result = await execute(context, [...prefix, 'rev-parse', `${head}^`]);
  if (result.code !== 0) {
    const root = await execute(context, [...prefix, 'rev-list', '--max-parents=0', head]);
    return root.code === 0 && cleanLine(root.stdout) === head
      ? {available: true, parent: null}
      : {available: false, parent: null};
  }
  const parent = cleanLine(result.stdout);
  return HEAD_PATTERN.test(parent)
    ? {available: true, parent}
    : {available: false, parent: null};
}

async function safeConfiguration(context, repository, bare) {
  const prefix = bare ? ['--git-dir', repository] : ['-C', repository];
  const result = await execute(context, [...prefix, 'config', '--local', '--name-only', '--list']);
  if (result.code !== 0) return false;
  const allowed = new Set([
    'core.bare',
    'core.filemode',
    'core.ignorecase',
    'core.logallrefupdates',
    'core.precomposeunicode',
    'core.repositoryformatversion',
    'extensions.objectformat',
  ]);
  return result.stdout.toString('utf8').split('\n').filter(Boolean).every((key) => allowed.has(key));
}

async function noAlternates(repository, bare) {
  const gitDirectory = bare ? repository : join(repository, '.git');
  return await regularOrMissing(join(gitDirectory, 'objects', 'info', 'alternates')) === 'missing';
}

async function safeRemoteHooks(remote) {
  try {
    const entries = await readdir(join(remote, 'hooks'), {withFileTypes: true});
    return entries.every((entry) => entry.isFile() && entry.name.endsWith('.sample'));
  } catch {
    return false;
  }
}

async function repositoryIsDedicated(context, repository, remote) {
  const localBare = await execute(context, ['-C', repository, 'rev-parse', '--is-bare-repository']);
  const remoteBare = await execute(context, ['--git-dir', remote, 'rev-parse', '--is-bare-repository']);
  const localBranch = await execute(context, ['-C', repository, 'symbolic-ref', '--quiet', '--short', 'HEAD']);
  const topLevel = await execute(context, ['-C', repository, 'rev-parse', '--show-toplevel']);
  const gitDirectory = await execute(context, ['-C', repository, 'rev-parse', '--absolute-git-dir']);
  const localGitState = await directoryOrMissing(join(repository, '.git'));
  return localBare.code === 0 && cleanLine(localBare.stdout) === 'false' &&
    remoteBare.code === 0 && cleanLine(remoteBare.stdout) === 'true' &&
    localBranch.code === 0 && cleanLine(localBranch.stdout) === BRANCH &&
    topLevel.code === 0 && cleanLine(topLevel.stdout) === repository &&
    gitDirectory.code === 0 && cleanLine(gitDirectory.stdout) === join(repository, '.git') &&
    localGitState === 'directory' &&
    await safeConfiguration(context, repository, false) &&
    await safeConfiguration(context, remote, true) &&
    await noAlternates(repository, false) &&
    await noAlternates(remote, true) &&
    await safeRemoteHooks(remote);
}

async function changedWorktreePaths(context, repository) {
  const commands = [
    ['diff', '--name-only', '-z'],
    ['diff', '--cached', '--name-only', '-z'],
    ['ls-files', '--others', '--exclude-standard', '-z'],
  ];
  const paths = new Set();
  for (const argumentsList of commands) {
    const result = await execute(context, ['-C', repository, ...argumentsList]);
    if (result.code !== 0) return {available: false, paths};
    for (const path of result.stdout.toString('utf8').split('\0').filter(Boolean)) paths.add(path);
  }
  return {available: true, paths};
}

async function exactInterruptedPrecommit(repository, changedPaths, paths, publicationState, headState, publicationBytes, headBytes, committedHeadBytes) {
  const allowed = new Set([paths.publication, paths.head]);
  if (changedPaths.size === 0 || [...changedPaths].some((path) => !allowed.has(path))) return false;
  if (publicationState !== 'regular') return false;
  try {
    if (!(await readFile(join(repository, paths.publication))).equals(publicationBytes)) return false;
    if (headState === 'regular') {
      const observedHeadBytes = await readFile(join(repository, paths.head));
      const expected = observedHeadBytes.equals(headBytes);
      const unchangedCommitted = !changedPaths.has(paths.head) && committedHeadBytes !== null &&
        observedHeadBytes.equals(committedHeadBytes);
      if (!expected && !unchangedCommitted) return false;
    }
    return headState === 'regular' || !changedPaths.has(paths.head);
  } catch {
    return false;
  }
}

async function restorePrecommit(context, repository, paths, oldHeadBytes, removeDirectory) {
  let ok = true;
  try {
    await rm(join(repository, paths.publication), {force: true});
    if (oldHeadBytes === null) await rm(join(repository, paths.head), {force: true});
    else await writeFile(join(repository, paths.head), oldHeadBytes, {flag: 'w', mode: 0o600});
    if (removeDirectory) await rmdir(join(repository, paths.directory));
  } catch {
    ok = false;
  }
  if (!await safeGitAdminState(repository, false)) return false;
  const unstage = await execute(context, ['-C', repository, 'reset', '--quiet', '--', paths.publication, paths.head]);
  if (unstage.code !== 0) {
    const removeIndex = await execute(context, ['-C', repository, 'rm', '--cached', '--quiet', '--ignore-unmatch', '--', paths.publication, paths.head]);
    if (removeIndex.code !== 0) ok = false;
  }
  const status = await execute(context, ['-C', repository, 'status', '--porcelain=v1', '-z', '--untracked-files=all']);
  return ok && status.code === 0 && status.stdout.length === 0;
}

export async function publishSuiteAnchorToGit(request, capabilities = {}) {
  try {
    exactRecord(request, [
      'version',
      'gitExecutable',
      'repositoryPath',
      'remotePath',
      'publication',
      'expectedPublicationDigest',
      'expectedProviderHead',
      'expectedCheckpointDigest',
      'trustPolicy',
      'expectedTrustPolicyDigest',
      'expectedSequence',
      'expectedPreviousPublicationDigest',
      'policyContext',
    ]);
    requireValue(
      request.version === VERSION && typeof request.gitExecutable === 'string' &&
      isAbsolute(request.gitExecutable) && resolve(request.gitExecutable) === request.gitExecutable &&
      typeof request.expectedPublicationDigest === 'string' && DIGEST_PATTERN.test(request.expectedPublicationDigest) &&
      (request.expectedProviderHead === null || (
        typeof request.expectedProviderHead === 'string' && HEAD_PATTERN.test(request.expectedProviderHead)
      )),
    );
    const executeGit = capabilities.executeGit ?? defaultExecuteGit;
    requireValue(typeof executeGit === 'function');
    const gitExecutable = await canonicalExistingPath(request.gitExecutable, 'git-custody.path-invalid');
    const repository = await canonicalExistingPath(request.repositoryPath, 'git-custody.path-invalid');
    const remote = await canonicalExistingPath(request.remotePath, 'git-custody.path-invalid');
    requireValue(!pathsOverlap(repository, remote), 'git-custody.repository-overlap');
    await requireSafeAdminPair(repository, remote);
    const publication = canonicalSuiteAnchorPublication(request.publication);
    const publicationDigest = computeSuiteAnchorPublicationDigest(publication);
    requireValue(publicationDigest === request.expectedPublicationDigest);
    verifySuiteAnchorPublication(publication, {
      expectedPublicationDigest: request.expectedPublicationDigest,
      storeId: publication.store.storeId,
      checkpoint: publication.checkpoint.value,
      expectedCheckpointDigest: request.expectedCheckpointDigest,
      trustPolicy: request.trustPolicy,
      expectedTrustPolicyDigest: request.expectedTrustPolicyDigest,
      expectedSequence: request.expectedSequence,
      expectedPreviousPublicationDigest: request.expectedPreviousPublicationDigest,
      policyContext: request.policyContext,
    });
    requireValue(
      (publication.sequence === 1 && request.expectedProviderHead === null) ||
      (publication.sequence > 1 && request.expectedProviderHead !== null),
    );
    const context = {executeGit, gitExecutable};
    if (!await repositoryIsDedicated(context, repository, remote)) {
      throw new GitRepositoryCustodyError('git-custody.repository-unsafe');
    }
    const paths = publicationPaths(publication, publicationDigest);
    const directoryState = await directoryOrMissing(join(repository, paths.directory));
    const publicationState = await regularOrMissing(join(repository, paths.publication));
    const headState = await regularOrMissing(join(repository, paths.head));
    requireValue(
      directoryState !== 'unsafe' && publicationState !== 'unsafe' && headState !== 'unsafe',
      'git-custody.repository-unsafe',
    );
    const publicationBytes = Buffer.from(`${stableStringify(publication)}\n`, 'utf8');
    const headBytes = Buffer.from(`${stableStringify({
      version: VERSION,
      publicationDigest,
      sequence: publication.sequence,
    })}\n`, 'utf8');
    const initialRemote = await resolveHead(context, remote, true);
    const initialLocal = await resolveHead(context, repository, false);
    if (!initialRemote.available || !initialLocal.available) {
      return receipt({outcome: 'unavailable', publicationDigest, expectedProviderHead: request.expectedProviderHead, observedProviderHead: initialRemote.head});
    }
    const committedHeadBytes = initialLocal.head === null
      ? null
      : await showFile(context, repository, false, initialLocal.head, paths.head);
    const worktreeChanges = await changedWorktreePaths(context, repository);
    const interruptedPrecommit = worktreeChanges.available && await exactInterruptedPrecommit(
      repository,
      worktreeChanges.paths,
      paths,
      publicationState,
      headState,
      publicationBytes,
      headBytes,
      committedHeadBytes,
    );
    if (!worktreeChanges.available || (worktreeChanges.paths.size > 0 && !interruptedPrecommit)) {
      throw new GitRepositoryCustodyError('git-custody.repository-unsafe');
    }
    await requireSafeAdminPair(repository, remote);

    if (initialLocal.head !== null && initialRemote.head === initialLocal.head &&
      await currentCommitMatches(
        context,
        repository,
        false,
        initialLocal.head,
        request.expectedProviderHead,
        publication,
        paths,
        publicationBytes,
        headBytes,
      ) && await currentCommitMatches(
        context,
        remote,
        true,
        initialRemote.head,
        request.expectedProviderHead,
        publication,
        paths,
        publicationBytes,
        headBytes,
      )) {
      return receipt({
        outcome: 'published',
        publicationDigest,
        expectedProviderHead: request.expectedProviderHead,
        observedProviderHead: initialRemote.head,
        publishedProviderHead: initialRemote.head,
        recovery: initialRemote.head === request.expectedProviderHead ? 'already-published' : 'lost-response-confirmed',
      });
    }

    let localHead = initialLocal.head;
    let recovery = 'none';
    if ((initialRemote.head === request.expectedProviderHead &&
      !await predecessorMatches(context, remote, true, initialRemote.head, publication)) ||
      (initialLocal.head === request.expectedProviderHead &&
      !await predecessorMatches(context, repository, false, initialLocal.head, publication))) {
      return receipt({outcome: 'diverged', publicationDigest, expectedProviderHead: request.expectedProviderHead, observedProviderHead: initialRemote.head});
    }
    if (localHead !== request.expectedProviderHead) {
      const exactPending = localHead !== null && initialRemote.head === request.expectedProviderHead &&
        await currentCommitMatches(
          context,
          repository,
          false,
          localHead,
          request.expectedProviderHead,
          publication,
          paths,
          publicationBytes,
          headBytes,
        );
      if (!exactPending) {
        return receipt({outcome: 'diverged', publicationDigest, expectedProviderHead: request.expectedProviderHead, observedProviderHead: initialRemote.head});
      }
      recovery = 'local-pending';
    } else {
      if (initialRemote.head !== request.expectedProviderHead) {
        return receipt({outcome: 'diverged', publicationDigest, expectedProviderHead: request.expectedProviderHead, observedProviderHead: initialRemote.head});
      }
      const oldHeadBytes = committedHeadBytes;
      let committed = false;
      try {
        await requireSafeAdminPair(repository, remote);
        if (directoryState === 'missing') await mkdir(join(repository, paths.directory), {mode: 0o700});
        requireValue(
          publicationState === 'missing' || interruptedPrecommit,
          'git-custody.repository-unsafe',
        );
        if (publicationState === 'missing') {
          await writeFile(join(repository, paths.publication), publicationBytes, {flag: 'wx', mode: 0o600});
        }
        await writeFile(join(repository, paths.head), headBytes, {flag: 'w', mode: 0o600});
        await requireSafeAdminPair(repository, remote);
        const add = await execute(context, ['-C', repository, 'add', '--', paths.publication, paths.head]);
        if (add.code !== 0) throw new Error('add');
        const staged = await execute(context, ['-C', repository, 'diff', '--cached', '--name-only', '-z']);
        const stagedPaths = staged.stdout.toString('utf8').split('\0').filter(Boolean).sort();
        if (staged.code !== 0 || JSON.stringify(stagedPaths) !== JSON.stringify([paths.head, paths.publication].sort())) {
          throw new Error('staged');
        }
        await requireSafeAdminPair(repository, remote);
        const commit = await execute(context, [
          '-C', repository, 'commit', '--quiet', '--no-gpg-sign', '--no-verify',
          '-m', `Publish suite anchor ${publication.sequence}`,
        ]);
        if (commit.code !== 0) throw new Error('commit');
        committed = true;
        await requireSafeAdminPair(repository, remote);
        const resolved = await resolveHead(context, repository, false);
        if (!resolved.available || resolved.head === null) throw new Error('head');
        localHead = resolved.head;
        const parent = await parentOf(context, repository, localHead);
        const postCommitChanges = await changedWorktreePaths(context, repository);
        if (!parent.available || parent.parent !== request.expectedProviderHead ||
          !postCommitChanges.available || postCommitChanges.paths.size !== 0 ||
          !await exactCommittedPublication(context, repository, false, localHead, paths, publicationBytes, headBytes)) {
          return receipt({outcome: 'pending', publicationDigest, expectedProviderHead: request.expectedProviderHead, observedProviderHead: initialRemote.head});
        }
      } catch {
        const ambiguous = await resolveHead(context, repository, false);
        if (ambiguous.available && ambiguous.head !== null && ambiguous.head !== initialLocal.head &&
          await currentCommitMatches(
            context,
            repository,
            false,
            ambiguous.head,
            request.expectedProviderHead,
            publication,
            paths,
            publicationBytes,
            headBytes,
          )) {
          return receipt({outcome: 'pending', publicationDigest, expectedProviderHead: request.expectedProviderHead, observedProviderHead: initialRemote.head, recovery: 'local-pending'});
        }
        if (committed) {
          return receipt({outcome: 'pending', publicationDigest, expectedProviderHead: request.expectedProviderHead, observedProviderHead: initialRemote.head});
        }
        const cleaned = await restorePrecommit(
          context,
          repository,
          paths,
          oldHeadBytes,
          initialLocal.head === null,
        );
        return receipt({outcome: cleaned ? 'unavailable' : 'cleanup-failed', publicationDigest, expectedProviderHead: request.expectedProviderHead, observedProviderHead: initialRemote.head});
      }
    }

    await requireSafeAdminPair(repository, remote);
    await execute(context, ['-C', repository, 'push', '--porcelain', remote, `${localHead}:${REF}`]);
    await requireSafeAdminPair(repository, remote);
    const finalRemote = await resolveHead(context, remote, true);
    if (!finalRemote.available) {
      return receipt({outcome: 'pending', publicationDigest, expectedProviderHead: request.expectedProviderHead, observedProviderHead: null, recovery});
    }
    if (finalRemote.head === localHead) {
      const exactRemote = await currentCommitMatches(
        context,
        remote,
        true,
        localHead,
        request.expectedProviderHead,
        publication,
        paths,
        publicationBytes,
        headBytes,
      );
      if (!exactRemote) {
        return receipt({outcome: 'diverged', publicationDigest, expectedProviderHead: request.expectedProviderHead, observedProviderHead: finalRemote.head});
      }
      return receipt({
        outcome: 'published',
        publicationDigest,
        expectedProviderHead: request.expectedProviderHead,
        observedProviderHead: finalRemote.head,
        publishedProviderHead: finalRemote.head,
        recovery: finalRemote.head === initialRemote.head ? 'already-published' : recovery,
      });
    }
    if (finalRemote.head === request.expectedProviderHead) {
      return receipt({outcome: 'pending', publicationDigest, expectedProviderHead: request.expectedProviderHead, observedProviderHead: finalRemote.head, recovery: 'local-pending'});
    }
    return receipt({outcome: 'diverged', publicationDigest, expectedProviderHead: request.expectedProviderHead, observedProviderHead: finalRemote.head});
  } catch (error) {
    throw asGitRepositoryCustodyError(error);
  }
}
