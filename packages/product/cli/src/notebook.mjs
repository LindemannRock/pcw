/** @copyright Copyright (c) 2026 LindemannRock */
import {link, lstat, mkdir, open, readdir, realpath, rename, stat, unlink} from 'node:fs/promises';
import {constants} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join, resolve, sep} from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {promisify} from 'node:util';
import {inspectCheckout} from '@lindemannrock/pcw-suite-store/tracking';
import {digestBytes} from './distribution.mjs';

// A same-filesystem rename preserves this physical identity. A copy must not
// acquire the original project's authority, even when every tracked byte matches.
export async function identity(path) {
  const info = await stat(path, {bigint: true});
  if (!info.isDirectory() || await realpath(path) !== resolve(path)) throw Error('Use a physical folder.');
  return digestBytes([info.dev, info.ino, info.birthtimeNs].join(':')).slice(7);
}

async function folder(path, create, privateOnly = true) {
  if (create) await mkdir(path, {mode: 0o700}).catch(error => {
    if (error.code !== 'EEXIST') throw error;
  });
  const info = await lstat(path);
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & (privateOnly ? 0o077 : 0o022)) ||
      await realpath(path) !== path) throw Error('Unsafe notebook.');
  return path;
}

function externalRoot(target) {
  const root = process.env.PCW_LOCAL_DIR || join(homedir(), '.pcw-local');
  if (resolve(root) !== root) throw Error('Use an absolute external storage path.');
  for (const project of [process.cwd(), resolve(target)]) {
    if (root === project || root.startsWith(project + sep)) throw Error('External storage overlaps project.');
  }
  return root;
}

export async function directory(create, target = '.') {
  const root = externalRoot(target);
  const path = join(root, await identity(target));
  try {
    await folder(root, create);
    await folder(path, create);
  } catch (error) {
    if (create || error.code !== 'ENOENT') throw error;
  }
  return path;
}

const run = promisify(execFile);
async function git(cwd, ...args) {
  const {stdout} = await run('git', ['--no-optional-locks', ...args], {
    cwd, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8', timeout: 5000, env: {PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null'},
  });
  return stdout;
}

// A tree digest cannot tell two branches or equal-tree revisions apart.
// Keep this local to the handoff. It never changes portable snapshot identities.
async function head(target) {
  const output = await git(target, 'rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD');
  const [commit, ref, end, ...extra] = output.split('\n');
  if (end !== '' || extra.length || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(commit) ||
      !(ref === 'HEAD' || ref.startsWith('refs/heads/')) || ref.includes('\uFFFD')) throw Error('Unknown Git target.');
  return {commit, branch: ref === 'HEAD' ? null : ref.slice('refs/heads/'.length)};
}

export async function trackedPaths(target, commit) {
  const names = await git(target, 'ls-tree', '-r', '-z', '--name-only', commit, '--');
  return new Set(names.split('\0').filter(Boolean));
}

export async function inspectCandidate(target) {
  const candidate = await head(target);
  const checkout = await inspectCheckout(target);
  const after = await head(target);
  if (candidate.commit !== after.commit || candidate.branch !== after.branch) throw Error('Git target changed.');
  return {...checkout, candidate};
}

// Do not edit tracked ignore rules or change the snapshot the user saved.
// Only append to the physical checkout's own exclude file, never a gitfile pointer.
async function protect(target, create) {
  if (await git(target, 'rev-parse', '--show-toplevel') !== target + '\n' ||
      await git(target, 'ls-files', '-z', '--', '.pcw/local')) throw Error('Unsafe private path.');
  const ignored = async () => {
    try {
      await git(target, 'check-ignore', '-q', '--', '.pcw/local/');
      return true;
    } catch (error) {
      if (error.code !== 1) throw error;
      return false;
    }
  };
  if (await ignored()) return;
  if (!create) throw Error('Local storage no longer ignored.');
  const admin = await folder(join(target, '.git'), false, false);
  const info = await folder(join(admin, 'info'), true, false);
  const file = await open(join(info, 'exclude'), constants.O_WRONLY | constants.O_APPEND |
    constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  try {
    const meta = await file.stat();
    if (!meta.isFile() || meta.uid !== process.getuid() || meta.nlink !== 1 || meta.mode & 0o022) throw Error('Unsafe Git exclude.');
    await file.writeFile('\n/.pcw/local/\n');
  } finally { await file.close(); }
  if (!await ignored()) throw Error('Add /.pcw/local/ to Git exclusions.');
}

async function local(target, create) {
  const root = join(target, '.pcw');
  if (create) await protect(target, true);
  await folder(root, create, false);
  const path = await folder(join(root, 'local'), create);
  if (!create) await protect(target, false);
  return path;
}

// A marker records only that history is expected. It can block a missing
// review, never grant authority or select an external path.
export async function reviewMarker(note, create = false) {
  const path = await local(note.target, false);
  const reviews = await folder(join(path, 'reviews'), create).catch(missing);
  if (!reviews) return false;
  const marker = join(reviews, note.id + '.json');
  if (create) await save(marker, JSON.stringify({request: note.id}));
  const value = await read(marker).catch(missing);
  if (value === null && !create) return false;
  if (value?.request !== note.id) throw Error('Invalid review reference.');
  return true;
}

async function save(path, data) {
  // Publish complete bytes without replacing a concurrent writer's record.
  const temp = join(dirname(path), '.pcw-' + randomUUID() + '.tmp');
  const file = await open(temp, 'wx', 0o600);
  try {
    try {
      await file.writeFile(data);
      await file.sync();
    } finally { await file.close(); }
    await link(temp, path);
  } finally { await unlink(temp); }
}

async function read(path, canonical = false, alias = null) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    let info = await file.stat();
    if (!alias && info.nlink === 2) {
      // Publication may still be removing the temporary name.
      await delay(30);
      info = await file.stat();
    }
    if (alias) {
      const other = await lstat(alias);
      if (!other.isFile() || info.dev !== other.dev || info.ino !== other.ino) throw Error('Invalid temporary link.');
    }
    if (!info.isFile() || info.nlink !== (alias ? 2 : 1) || info.uid !== process.getuid() || (info.mode & 0o077) ||
        info.size > 32768) throw Error('Unsafe note.');
    const bytes = await file.readFile();
    const value = JSON.parse(new TextDecoder('utf8', {fatal: true}).decode(bytes));
    if (canonical && !bytes.equals(Buffer.from(JSON.stringify(value)))) throw Error('Invalid private record.');
    return value;
  } finally { await file.close(); }
}

const plain = value => typeof value === 'string' && value.trim() && value.length <= 4096 &&
  !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);

// A personal suggestion, never authority. Existing short IDs remain valid.
export const ownerName = value => !!plain(value) && value === value.trim() && value.length <= 128 &&
  /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._:'’–-]*$/u.test(value);

export async function preferredOwner(target) {
  const root = externalRoot(target);
  if (!await folder(root, false).catch(missing)) return;
  const path = join(root, 'owner.json');
  if (!await lstat(path).catch(missing)) return;
  const data = await read(path);
  if (data?.version !== 1 || !ownerName(data.name)) throw Error('Invalid owner preference.');
  return data.name;
}

export async function rememberOwner(target, name) {
  if (!ownerName(name)) throw Error('Invalid owner name.');
  const root = await folder(externalRoot(target), true);
  if (await preferredOwner(target) === name) return;
  const temp = join(root, randomUUID() + '.tmp');
  const file = await open(temp, 'wx', 0o600);
  try {
    try { await file.writeFile(JSON.stringify({version: 1, name})); } finally { await file.close(); }
    await rename(temp, join(root, 'owner.json'));
  } catch (error) {
    await unlink(temp).catch(missing);
    throw error;
  }
}

export async function suggestedOwner() {
  try {
    const {stdout} = await run('git', ['config', '--global', '--get', 'user.name'], {
      cwd: homedir(), encoding: 'utf8', timeout: 2000, maxBuffer: 1024,
    });
    const name = stdout.trim();
    if (ownerName(name)) return name;
  } catch { /* A global Git name is optional. Never use a repository's settings. */ }
}

function valid(note) {
  return note?.version === 1 && plain(note.target) && resolve(note.target) === note.target &&
    plain(note.key) && plain(note.snapshot) && Number.isSafeInteger(note.created) && Number.isFinite(new Date(note.created).getTime()) &&
    (note.kind === 'project' || (note.kind === 'request' &&
      (note.previousId === undefined || (typeof note.previousId === 'string' && /^[a-f0-9-]{36}$/u.test(note.previousId))) &&
      (note.files === undefined || (Array.isArray(note.files) && note.files.every(path => typeof path === 'string') &&
        JSON.stringify(fileList(note.files.join(','))) === JSON.stringify(note.files))) && plain(note.question) && (note.expected === '' || plain(note.expected))) ||
      (note.kind === 'run' && plain(note.store) && resolve(note.store) === note.store && plain(note.line)));
}

// Keep every record addressable. Only an explicit, unambiguous predecessor
// link groups versions; matching titles never establish a relationship.
export function versions(items) {
  const byId = new Map(items.map(item => [item.id, item]));
  const parents = new Map();
  const children = new Map();
  for (const item of items) {
    const prior = byId.get(item.previousId);
    if (!prior || prior.created >= item.created || prior.question !== item.question ||
        prior.expected !== item.expected || prior.target !== item.target ||
        prior.kind === 'run' || item.kind === 'run') continue;
    children.set(prior.id, children.has(prior.id) ? null : item);
  }
  for (const [id, child] of children) if (child) parents.set(child.id, byId.get(id));
  return items.filter(item => !children.get(item.id)).map(latest => {
    const history = [];
    for (let prior = parents.get(latest.id); prior; prior = parents.get(prior.id)) history.push(prior);
    return {latest, history};
  });
}

export function fileList(text) {
  const paths = text.split(',').map(path => path.trim());
  if (paths.length > 30 || paths.some(path => !plain(path) || path.includes('\\') ||
      path.includes('*') || path.split('/').some(part => ['', '.', '..', '.git'].includes(part)))) return null;
  return [...new Set(paths)];
}

// A path comparison is a navigation hint, never acceptance or claim reuse.
export async function compareFiles(target, saved, current, files) {
  if (saved && saved === current) return {label: 'Unchanged', paths: []};
  const tree = /^git-tree:(?:sha1:([a-f0-9]{40})|sha256:([a-f0-9]{64}))$/u;
  if (!tree.test(saved) || !tree.test(current)) return {label: 'Scope unknown',
    reason: 'A snapshot is unavailable or contains uncommitted work. PCW cannot reconstruct an exact file list.'};
  try {
    const result = await git(target, 'diff-tree', '--no-commit-id', '--no-renames', '--no-ext-diff',
      '--no-textconv', '-r', '-z', '--name-status', saved.split(':')[2], current.split(':')[2], '--');
    const entries = result.split('\0');
    const paths = [];
    const kinds = [];
    for (let i = 0; i < entries.length - 1; i += 2) {
      paths.push(entries[i + 1]);
      kinds.push(({A: 'Added', D: 'Deleted', M: 'Modified', T: 'Type changed'})[entries[i]] ?? 'Changed');
    }
    if (!paths.length || paths.some(path => path.includes('\uFFFD'))) throw Error();
    if (!files?.length) return {label: 'Scope unknown', paths, kinds};
    const relevant = paths.filter(path => files.some(file => path === file || path.startsWith(file + '/')));
    return {label: relevant.length ? 'Recheck needed' : 'Outside scope', paths, relevant, kinds};
  } catch {
    return {label: 'Scope unknown', reason: 'Git could not compare the saved and current trees. Check the original checkout and history.'};
  }
}

export async function fileDifference(target, saved, current, path) {
  const comparison = await compareFiles(target, saved, current);
  if (!comparison.paths?.includes(path)) return 'This comparison is no longer available.';
  try {
    const patch = await git(target, '--no-pager', '--literal-pathspecs', 'diff', '--no-color', '--no-ext-diff',
      '--no-textconv', '--no-renames', '--unified=2', saved.split(':')[2], current.split(':')[2], '--', path);
    return patch.trimEnd().replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, c =>
      c === '\n' ? c : c === '\t' ? '    ' : '\\u{' + c.codePointAt(0).toString(16) + '}');
  } catch {
    return 'Cannot display this difference here. It may be too large. Inspect the saved trees in Git.';
  }
}

const groups = {request: 'requests', run: 'handoffs'};
const warning = 'Local notes could not be read. Check permissions, project identity and Git exclusions before continuing.';
const missing = error => {
  if (error.code !== 'ENOENT') throw error;
  return null;
};

export async function remember(target, snapshot, fields) {
  target = resolve(target);
  const key = await identity(target);
  const note = {...fields, version: 1, target, key, snapshot, created: Date.now()};
  const data = JSON.stringify(note);
  if (!valid(note) || Buffer.byteLength(data) > 32768) throw Error('Invalid note.');
  const id = randomUUID();
  if (note.kind === 'project') {
    await save(join(await directory(true), id + '.json'), data);
  } else {
    const path = await local(target, true);
    const existing = await notebook(target);
    if (existing.warning) throw Error(existing.warning);
    if (note.previousId && !versions(existing.notes).some(({latest}) => latest.id === note.previousId &&
        latest.kind === 'request' && latest.created < note.created && latest.question === note.question &&
        latest.expected === note.expected)) throw Error('Invalid previous version.');
    const group = await folder(join(path, groups[note.kind]), true);
    const name = id + '.json';
    await git(target, 'check-ignore', '-q', '--', '.pcw/local/' + groups[note.kind] + '/' + name);
    if (await identity(target) !== key) throw Error('Project changed.');
    // Resolve the path from the caller on read, never from checkout data.
    await save(join(group, name), JSON.stringify({...note, target: undefined}));
  }
  return {...note, id};
}

class RecoveryError extends Error {}
const recovery = error => ({notes: [], warning: error instanceof RecoveryError ? error.message : warning});

const pendingName = name => /^\.pcw-[a-f0-9-]{36}\.tmp$/u.test(name);

async function interruptedAlias(path, names) {
  const info = await lstat(path, {bigint: true});
  if (!info.isFile() || info.nlink !== 2n || info.uid !== BigInt(process.getuid()) || info.mode & 0o077n) return;
  for (const name of names.filter(pendingName)) {
    const alias = await lstat(join(dirname(path), name), {bigint: true}).catch(missing);
    if (alias?.dev === info.dev && alias.ino === info.ino && alias.nlink === 2n) return name;
  }
}

async function records(path, kind, target, key) {
  const notes = [];
  // If publication was interrupted between link and unlink, diagnose the
  // published record before its temporary alias, regardless of directory order.
  const names = await readdir(path);
  names.sort((a, b) => Number(a.startsWith('.')) - Number(b.startsWith('.')));
  for (const name of names) {
    const file = join(path, name);
    const pending = pendingName(name);
    if (name === '.DS_Store' || pending) {
      let info = pending ? await lstat(file).catch(missing) : await lstat(file);
      if (pending && info?.nlink === 2) {
        await delay(30);
        info = await lstat(file).catch(missing);
      }
      if (!info) continue;
      if (info.isFile() && info.nlink === 1 && info.uid === process.getuid() &&
          (!pending || !(info.mode & 0o077))) continue;
      throw Error('Unsafe metadata.');
    }
    if (!/^[a-f0-9-]{36}\.json$/u.test(name)) throw Error('Unexpected note.');
    let note;
    try {
      note = await read(file);
      if (kind !== 'project') note.target = target;
      if (!valid(note) || note.kind !== kind) throw Error('Invalid note.');
    } catch {
      const location = kind === 'project' ? 'connected-project record ' + name : groups[kind] + '/' + name;
      const alias = await interruptedAlias(file, names);
      if (alias) throw new RecoveryError('Possible interrupted save of ' + location +
        '. Stop writers and verify the temporary hard link ' + alias + ' before removing only that temporary name. Keep the JSON record.');
      throw new RecoveryError('Local notes could not be read. Check permissions and ownership of ' +
        location + '. If damaged, restore the original from a verified backup before continuing.');
    }
    if (kind !== 'project' && note.key !== key) {
      throw new RecoveryError('Project identity changed. Recover the original checkout and its private history. Do not copy approvals.');
    }
    notes.push({...note, id: name.slice(0, -5)});
  }
  return notes;
}

// Only explicit links are read from the installation's private directory.
export async function connections() {
  try {
    const path = await directory(false);
    if (!await lstat(path).catch(missing)) return {notes: []};
    const notes = await records(path, 'project');
    return {notes: notes.sort((a, b) => b.created - a.created)};
  } catch (error) { return recovery(error); }
}

export async function notebook(target = '.') {
  try {
    target = resolve(target);
    const key = await identity(target);
    const path = await local(target, false).catch(missing);
    if (!path) return {notes: []};
    const notes = [];
    for (const [kind, name] of Object.entries(groups)) {
      const group = await folder(join(path, name), false).catch(missing);
      if (group) notes.push(...await records(group, kind, target, key));
    }
    return {notes: notes.sort((a, b) => b.created - a.created)};
  } catch (error) { return recovery(error); }
}

export const unknownReview = 'Previous reviews: unknown. PCW cannot tell what others have checked.';

export function requestText(note, checkout) {
  const changed = checkout.snapshot !== note.snapshot;
  return ['Review request · not approval', 'Check: ' + JSON.stringify(note.question),
    note.expected && 'Expected: ' + JSON.stringify(note.expected),
    note.files && 'Files in scope: ' + JSON.stringify(note.files),
    checkout.status === 'unavailable' ? 'Cannot check the project files. Locate the original project.'
      : changed ? 'Files changed since this request. Recheck the request with the owner.'
      : 'Project files unchanged since the request was saved.',
    note.previousId ? 'Earlier version on file. No approval carries over.' : unknownReview, 'Please check for earlier work before starting a review.'].filter(Boolean).join('\n');
}

export async function writing(note) {
  return Boolean(await lstat(join(await local(note.target, false), note.id + '.lock')).catch(missing));
}

// A successor and a review transition must never race on the same request.
export async function withRequestLock(note, operation) {
  if (!/^[a-f0-9-]{36}$/u.test(note.id)) throw Error('Invalid request.');
  const path = join(await local(note.target, false), note.id + '.lock');
  const lock = await open(path, 'wx', 0o600);
  try {
    await lock.writeFile(JSON.stringify({pid: process.pid, created: Date.now()}));
    return await operation();
  }
  finally {
    await lock.close();
    await unlink(path);
  }
}

// Implementation notes stay outside both the checkout and the review ledger.
export async function workFolder(target, create) {
  return folder(await directory(create, target) + '.work', create);
}
export const privateFolder = folder;
export const readWorkRecord = (path, alias) => read(path, true, alias);
export const publishWorkRecord = save;
