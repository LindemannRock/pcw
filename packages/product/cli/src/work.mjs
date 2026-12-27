/** @copyright Copyright (c) 2026 LindemannRock */
import {randomUUID} from 'node:crypto';
import {lstat, mkdtemp, readdir, realpath, rename} from 'node:fs/promises';
import {dirname, join, resolve, sep} from 'node:path';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {parseObject} from './discover.mjs';
import {digestBytes} from './distribution.mjs';
import {directory, identity, inspectCandidate, privateFolder, publishWorkRecord, readWorkRecord, workFolder} from './notebook.mjs';

export const usage = `Usage: pcw work show ID [--target DIR] --json
       pcw work save ID [--target DIR] --json
       pcw work backup DIR [--target DIR] --json
       pcw work restore DIR --expected DIGEST [--target DIR] --json
Stop writers. Use a new absolute backup directory outside storage and repositories.
Retain the returned checkpoint separately. Restore only to absent or empty private work storage
for the same physical checkout. These commands cover implementation notes only.
Use a short lowercase task ID. Save reads JSON from stdin. First save:
{"snapshot":"...","candidate":{"branch":"main","commit":"..."},"intent":{"request":"...","source":"...","limits":"..."},"progress":"...","checks":[{"name":"...","result":"passed","detail":"..."}],"next":"..."}
Supply candidate from status (branch and commit) to bind the intended target.
Required at first save, after branch or commit changes, or for older unbound notes. Confirm
the new target against the owner's instructions before continuing.
Later saves replace intent with checkpoint from show. Each save describes only
that snapshot. Check results: passed, failed, pending, inconclusive. Use [] for none.
Private reported context only. No permissions, commits or approvals are issued.
`;

const validId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/u.test(id);
const text = value => typeof value === 'string' && value.trim() && value.length <= 4096 &&
  !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value.replace(/[\r\n\t]/gu, ''));
const exact = (item, keys) => item && typeof item === 'object' && !Array.isArray(item) &&
  Object.keys(item).length === keys.length && keys.every(key => Object.hasOwn(item, key));
const digest = data => digestBytes(stableStringify(data));
const snapshot = value => typeof value === 'string' && /^(?:git-tree:sha1:[a-f0-9]{40}|git-(?:tree|worktree):sha256:[a-f0-9]{64})$/u.test(value);
const permission = 'Reported context only. Verify the owner source and current instructions. No action is authorized by this note.';

function sameTarget(a, b) {
  return Boolean(a && b && a.branch === b.branch && a.commit === b.commit);
}

function valid(data, first) {
  const fields = ['snapshot', first ? 'intent' : 'checkpoint', 'progress', 'checks', 'next'];
  if (data?.candidate !== undefined) {
    fields.push('candidate');
    if (!exact(data.candidate, ['branch', 'commit'])) return false;
    const {branch, commit} = data.candidate;
    if (typeof commit !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(commit) ||
        !(branch === null || (typeof branch === 'string' && branch.length > 0 && branch.length <= 4096 && !/\p{Cc}/u.test(branch)))) return false;
  }
  return exact(data, fields) &&
    snapshot(data.snapshot) && text(data.progress) && text(data.next) &&
    (first ? exact(data.intent, ['request', 'source', 'limits']) && Object.values(data.intent).every(text)
      : typeof data.checkpoint === 'string' && /^sha256:[0-9a-f]{64}$/u.test(data.checkpoint)) &&
    Array.isArray(data.checks) && data.checks.length <= 64 && data.checks.every(check =>
      exact(check, ['name', 'result', 'detail']) && text(check.name) && text(check.detail) &&
      ['passed', 'failed', 'pending', 'inconclusive'].includes(check.result));
}

const missing = error => { if (error.code !== 'ENOENT') throw error; };
const exists = async path => Boolean(await lstat(path).catch(missing));
const marker = folder => folder + '-known';

// A separate per-task receipt catches a truncated tail even when the remaining
// chain is internally consistent. A newer published record can survive a crash
// between publication and receipt replacement, so check the recorded prefix.
async function checkReceipts(folder, tasks) {
  const root = marker(folder);
  if (!await exists(root)) return;
  await privateFolder(root, false);
  for (const file of await readdir(root)) {
    if (file === '.DS_Store') continue;
    const id = file.slice(0, -5);
    if (!validId(id) || file !== id + '.json') throw Error();
    const receipt = await readWorkRecord(join(root, file));
    if (!exact(receipt, ['revision', 'checkpoint']) || !Number.isSafeInteger(receipt.revision)) throw Error();
    const record = tasks.get(id)?.[receipt.revision];
    if (!record || digest(record) !== receipt.checkpoint) throw Error('missing-history');
  }
}

async function rememberHead(folder, record) {
  const root = await privateFolder(marker(folder), true);
  const temp = join(dirname(folder), '.pcw-receipt-' + randomUUID());
  await publishWorkRecord(temp, JSON.stringify({revision: record.revision, checkpoint: digest(record)}));
  await rename(temp, join(root, record.id + '.json'));
}

async function history(target, create = false, rescue = false) {
  const path = await directory(false, target) + '.work';
  const known = await exists(marker(path));
  if (known) await privateFolder(marker(path), false);
  if (!await exists(path)) {
    if (known) throw Error('missing-history');
    if (!create) return {tasks: new Map()};
  }
  const folder = await workFolder(target, create);
  if (path !== folder) throw Error();
  const result = await inspectHistory(folder, await identity(target), rescue);
  if (known) await checkReceipts(folder, result.tasks);
  if (known && !result.tasks.size) throw Error('missing-history');
  return result;
}

// A stopped writer may leave a partial file or two names for one published file.
// Recovery copies only validated published records and never unlinks either name.
async function inspectHistory(folder, key, rescue = false) {
  const tasks = new Map();
  const names = (await readdir(folder)).sort();
  const aliases = new Map();
  const remaining = new Set();
  let incomplete = 0;
  for (const name of names) {
    if (!name.startsWith('.pcw-')) continue;
    if (!/^\.pcw-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.tmp$/u.test(name)) throw Error();
    const path = join(folder, name);
    const info = await lstat(path);
    if (!info.isFile() || info.uid !== process.getuid() || info.mode & 0o077 || info.nlink > 2) throw Error();
    if (!rescue) throw Error(info.nlink === 2 ? 'linked-save' : 'partial-save');
    if (info.nlink === 1) incomplete++;
    else {
      const inode = info.dev + ':' + info.ino;
      aliases.set(inode, path);
      remaining.add(inode);
    }
  }
  for (const name of names) {
    if (name === '.DS_Store' || name.startsWith('.pcw-')) continue;
    const [id] = name.split('.');
    const events = tasks.get(id) ?? [];
    if (!validId(id) || name !== filename(id, events.length)) throw Error();
    const path = join(folder, name);
    let alias;
    if (aliases.size) {
      const info = await lstat(path);
      const inode = info.dev + ':' + info.ino;
      alias = aliases.get(inode);
      if (alias) remaining.delete(inode);
    }
    const saved = await readWorkRecord(path, alias);
    if (!exact(saved, ['record', 'checksum']) || saved.checksum !== digest(saved.record)) throw Error();
    const {record} = saved;
    if (!exact(record, ['version', 'key', 'id', 'revision', 'created', 'data']) ||
        record.version !== (record.data?.candidate ? 2 : 1) || record.key !== key || record.id !== id || record.revision !== events.length ||
        !Number.isSafeInteger(record.created) || !valid(record.data, events.length === 0) ||
        (events.length && record.data.checkpoint !== digest(events.at(-1)))) throw Error();
    events.push(record);
    tasks.set(id, events);
  }
  if (remaining.size) throw Error();
  // Each head commits to all preceding revisions. Order by filename, never time.
  const checkpoint = digest({version: 1, key, heads: [...tasks.values()].map(events => digest(events.at(-1)))});
  return {tasks, folder, key, checkpoint, incomplete, linked: aliases.size};
}

const filename = (id, revision) => id + '.' + String(revision).padStart(8, '0') + '.json';

function comparison(data, checkout) {
  // Dirty snapshots include their baseline. Committing identical bytes changes
  // the identifier without establishing that the working files changed.
  const comparable = (data.candidate && data.candidate.commit === checkout.candidate?.commit) ||
    (data.snapshot.startsWith('git-tree:') && checkout.snapshot?.startsWith('git-tree:'));
  const files = !checkout.snapshot ? 'unknown' : data.snapshot === checkout.snapshot ? 'matched'
    : comparable ? 'changed' : 'unknown';
  const target = !data.candidate || !checkout.candidate ? 'unknown'
    : data.candidate.branch !== checkout.candidate.branch ? 'branch-changed'
    : data.candidate.commit !== checkout.candidate.commit ? 'commit-changed' : 'matched';
  return {files, target, comparison: files === 'changed' ? 'changed' : target === 'matched' ? files : target === 'unknown' ? 'unknown' : 'changed'};
}

function summary(events, checkout) {
  const {id, revision, created, data} = events.at(-1);
  return {id, revision, created, ...comparison(data, checkout), reported: data.checks.map(check => check.result)};
}

export async function workStatus(target, checkout) {
  try {
    const {tasks, checkpoint} = await history(target);
    if (!tasks.size) return;
    return {status: 'available', checkpoint, tasks: [...tasks.values()].map(events => summary(events, checkout))
      .sort((a, b) => b.created - a.created)};
  } catch (error) {
    const messages = new Map([
      ['missing-history', 'Private work history is missing or conflicts with saved checkpoints. Verify the latest backup before continuing.'],
      ['partial-save', 'Unpublished temporary work file found. Stop writers and retry. Back up published revisions separately.'],
      ['linked-save', 'Possible interrupted publication. Stop writers and retry. Back up published revisions before recovery.'],
    ]);
    return {status: 'hold', reason: messages.has(error.message) ? error.message : 'unavailable',
      nextAction: messages.get(error.message) ?? 'Check private work history for incomplete saves or unsafe files before continuing.'};
  }
}

export function workLines(work) {
  if (!work) return [];
  if (work.status === 'hold') return [work.nextAction];
  return ['Implementation notes (reported only): ' + work.tasks.length,
    ...work.tasks.slice(0, 5).map(task => task.id + ' · files ' + task.files + ' · target ' + task.target +
      ' · ' + (task.reported.length ? [...new Set(task.reported)].join(', ') : 'no checks reported'))];
}

async function input(stream) {
  if (stream.isTTY) throw Error();
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += Buffer.byteLength(chunk);
    if (size > 32768) throw Error();
    chunks.push(Buffer.from(chunk));
  }
  const raw = new TextDecoder('utf8', {fatal: true}).decode(Buffer.concat(chunks));
  return parseObject(raw);
}

export async function workCli(args, io, setupState) {
  const [action, id, ...options] = args;
  const transfer = action === 'backup' || action === 'restore';
  const respond = (result, code = 0) => {
    io.stdout.write(stableStringify(code ? {ok: false, error: {code: 'work.' + result}} : {ok: true, result}) + '\n');
    return code;
  };
  if (options.includes('--target') && options[options.indexOf('--target') + 1] === '--json') return respond('usage', 2);
  const index = options.indexOf('--json');
  if (index >= 0) options.splice(index, 1);
  let expected;
  if (action === 'restore') {
    const at = options.indexOf('--expected');
    if (at < 0 || !/^sha256:[a-f0-9]{64}$/u.test(options[at + 1])) return respond('usage', 2);
    expected = options[at + 1];
    options.splice(at, 2);
  }
  if ((transfer ? !id || resolve(id) !== id : !validId(id) || !['save', 'show'].includes(action)) || index < 0 ||
      (options.length && (options.length !== 2 || options[0] !== '--target' || !options[1] || options[1].startsWith('-')))) {
    return respond('usage', 2);
  }
  const target = resolve(options[1] ?? '.');
  const save = action === 'save';
  const data = save ? await input(io.stdin).catch(() => null) : null;
  if (save && !valid(data, true) && !valid(data, false)) return respond('input', 2);
  try {
    if ((await setupState()).status !== 'valid') return respond('setup', 1);
    if (transfer) return await transferWork(target, id, expected, respond);
    const checkout = await inspectCandidate(target).catch(() => ({}));
    if (save && data.intent && !data.candidate) return respond('confirm-target', 1);
    if (save && (data.snapshot !== checkout.snapshot || (data.candidate && !sameTarget(data.candidate, checkout.candidate)))) return respond('checkout-changed', 1);
    const {tasks, folder, key} = await history(target, save && Boolean(data.intent));
    const events = tasks.get(id) ?? [];
    if (!save) {
      if (!events.length) return respond('not-found', 1);
      return respond({...summary(events, checkout), permission, checkpoint: digest(events.at(-1)),
        currentCandidate: checkout.candidate ?? null, intent: events[0].data.intent, history: events.map(({created, data}) => ({
          created, snapshot: data.snapshot, progress: data.progress, checks: data.checks, next: data.next,
          candidate: data.candidate ?? null, ...comparison(data, checkout),
        }))});
    }
    if (events.length ? data.checkpoint !== digest(events.at(-1)) : !data.intent) return respond('conflict', 1);
    if (events.length && !sameTarget(events.at(-1).data.candidate, checkout.candidate) && !data.candidate) {
      return respond('confirm-target', 1);
    }
    const revision = events.length;
    const record = {version: 2, key, id, revision, created: Date.now(), data: {...data, candidate: checkout.candidate}};
    if (!valid(record.data, !revision)) return respond('checkout-changed', 1);
    const bytes = JSON.stringify({record, checksum: digest(record)});
    if (Buffer.byteLength(bytes) > 32768) return respond('input', 2);
    const latest = await inspectCandidate(target);
    if (await identity(target) !== key || latest.snapshot !== data.snapshot ||
        !sameTarget(latest.candidate, checkout.candidate)) return respond('checkout-changed', 1);
    // One exclusive destination per revision. Two writers cannot both advance it.
    await privateFolder(marker(folder), true);
    await publishWorkRecord(join(folder, filename(id, revision)), bytes);
    await rememberHead(folder, record);
    return respond({id, revision, checkpoint: digest(record)});
  } catch (error) {
    return respond(error.code === 'EEXIST' ? 'conflict' : 'unconfirmed-check-history', 1);
  }
}

async function availableDestination(path, restore) {
  if (!await exists(path)) return true;
  return Boolean(restore) && (await readdir(await privateFolder(path, false))).length === 0;
}

async function transferWork(target, backup, expected, respond) {
  const key = await identity(target);
  const active = await directory(false, target) + '.work';
  const parent = dirname(backup);
  if (await realpath(parent) !== parent || [target, process.cwd(), dirname(active)].some(root =>
    backup === root || backup.startsWith(root + sep) || root.startsWith(backup + sep))) return respond('unsafe-location', 1);
  for (let path = parent; path !== dirname(path); path = dirname(path)) {
    if (await exists(join(path, '.git'))) return respond('unsafe-location', 1);
  }
  const destination = expected ? active : backup;
  if (!await availableDestination(destination, expected)) return respond('destination-exists', 1);
  const source = expected
    ? await inspectHistory(await privateFolder(backup, false), key)
    : await history(target, false, true);
  if (!source.tasks.size) return respond('no-history', 1);
  if (expected && expected !== source.checkpoint) return respond('checkpoint-mismatch', 1);
  if (expected) {
    try { await checkReceipts(active, source.tasks); }
    catch { return respond('history-conflict', 1); }
    if (await directory(true, target) + '.work' !== active) throw Error();
  }
  // Stage beside the destination. An interruption cannot expose a partial chain.
  const stage = await mkdtemp(join(dirname(destination), '.pcw-staging-'));
  for (const events of source.tasks.values()) {
    for (const record of events) {
      await publishWorkRecord(join(stage, filename(record.id, record.revision)), JSON.stringify({record, checksum: digest(record)}));
    }
  }
  const verified = await inspectHistory(stage, key);
  const current = await inspectHistory(source.folder, key, !expected);
  if (verified.checkpoint !== source.checkpoint || current.checkpoint !== source.checkpoint ||
      await identity(target) !== key || !await availableDestination(destination, expected)) return respond('conflict', 1);
  if (expected) await privateFolder(marker(active), true);
  await rename(stage, destination);
  if (expected) {
    for (const events of source.tasks.values()) await rememberHead(active, events.at(-1));
  }
  const result = await inspectHistory(await privateFolder(destination, false), key);
  if (result.checkpoint !== source.checkpoint) throw Error();
  return respond({action: expected ? 'restore' : 'backup', checkpoint: result.checkpoint,
    tasks: result.tasks.size, skippedUnpublished: source.incomplete, recoveredLinks: source.linked});
}
