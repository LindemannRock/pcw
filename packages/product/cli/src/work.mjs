/** @copyright Copyright (c) 2026 LindemannRock */
import {readdir} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {inspectCheckout} from '@proof-carrying-workflows/suite-store/tracking';
import {parseObject} from './discover.mjs';
import {digestBytes} from './distribution.mjs';
import {identity, publishWorkRecord, readWorkRecord, workFolder} from './notebook.mjs';

export const usage = `Usage: pcw work show ID [--target DIR] --json
       pcw work save ID [--target DIR] --json
Use a short lowercase task ID. Save reads JSON from stdin. First save:
{"snapshot":"...","intent":{"request":"...","source":"...","limits":"..."},"progress":"...","checks":[{"name":"...","result":"passed","detail":"..."}],"next":"..."}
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

function valid(data, first) {
  return exact(data, ['snapshot', first ? 'intent' : 'checkpoint', 'progress', 'checks', 'next']) &&
    snapshot(data.snapshot) && text(data.progress) && text(data.next) &&
    (first ? exact(data.intent, ['request', 'source', 'limits']) && Object.values(data.intent).every(text)
      : typeof data.checkpoint === 'string' && /^sha256:[0-9a-f]{64}$/u.test(data.checkpoint)) &&
    Array.isArray(data.checks) && data.checks.length <= 64 && data.checks.every(check =>
      exact(check, ['name', 'result', 'detail']) && text(check.name) && text(check.detail) &&
      ['passed', 'failed', 'pending', 'inconclusive'].includes(check.result));
}

async function history(target, create = false) {
  const tasks = new Map();
  const folder = await workFolder(target, create).catch(error => {
    if (create || error.code !== 'ENOENT') throw error;
  });
  if (!folder) return {tasks};
  const key = await identity(target);
  for (const name of (await readdir(folder)).sort()) {
    if (name === '.DS_Store') continue;
    const [id] = name.split('.');
    const events = tasks.get(id) ?? [];
    if (!validId(id) || name !== filename(id, events.length)) throw Error();
    const saved = await readWorkRecord(join(folder, name));
    if (!exact(saved, ['record', 'checksum']) || saved.checksum !== digest(saved.record)) throw Error();
    const {record} = saved;
    if (!exact(record, ['version', 'key', 'id', 'revision', 'created', 'data']) ||
        record.version !== 1 || record.key !== key || record.id !== id || record.revision !== events.length ||
        !Number.isSafeInteger(record.created) || !valid(record.data, events.length === 0) ||
        (events.length && record.data.checkpoint !== digest(events.at(-1)))) throw Error();
    events.push(record);
    tasks.set(id, events);
  }
  return {tasks, folder, key};
}

const filename = (id, revision) => id + '.' + String(revision).padStart(8, '0') + '.json';

function summary(events, checkout) {
  const {id, revision, created, data} = events.at(-1);
  const comparison = !checkout.snapshot ? 'unknown' : data.snapshot === checkout.snapshot ? 'matched' : 'changed';
  return {id, revision, created, comparison, reported: data.checks.map(check => check.result)};
}

export async function workStatus(target, checkout) {
  try {
    const {tasks} = await history(target);
    if (!tasks.size) return;
    return {status: 'available', tasks: [...tasks.values()].map(events => summary(events, checkout))
      .sort((a, b) => b.created - a.created)};
  } catch {
    return {status: 'hold', nextAction: 'Check private work history for incomplete saves or unsafe files before continuing.'};
  }
}

export function workLines(work) {
  if (!work) return [];
  if (work.status === 'hold') return [work.nextAction];
  return ['Implementation notes (reported only): ' + work.tasks.length,
    ...work.tasks.slice(0, 5).map(task => task.id + ' · checkout ' + task.comparison +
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
  const respond = (result, code = 0) => {
    io.stdout.write(stableStringify(code ? {ok: false, error: {code: 'work.' + result}} : {ok: true, result}) + '\n');
    return code;
  };
  if (options.includes('--target') && options[options.indexOf('--target') + 1] === '--json') return respond('usage', 2);
  const index = options.indexOf('--json');
  if (index >= 0) options.splice(index, 1);
  if (!validId(id) || !['save', 'show'].includes(action) || index < 0 ||
      (options.length && (options.length !== 2 || options[0] !== '--target' || !options[1] || options[1].startsWith('-')))) {
    return respond('usage', 2);
  }
  const target = resolve(options[1] ?? '.');
  const save = action === 'save';
  const data = save ? await input(io.stdin).catch(() => null) : null;
  if (save && !valid(data, true) && !valid(data, false)) return respond('input', 2);
  try {
    if ((await setupState()).status !== 'valid') return respond('setup', 1);
    const checkout = await inspectCheckout(target).catch(() => ({}));
    if (save && data.snapshot !== checkout.snapshot) return respond('checkout-changed', 1);
    const {tasks, folder, key} = await history(target, save);
    const events = tasks.get(id) ?? [];
    if (!save) {
      if (!events.length) return respond('not-found', 1);
      return respond({...summary(events, checkout), permission, checkpoint: digest(events.at(-1)),
        intent: events[0].data.intent, history: events.map(({created, data}) => ({
          created, snapshot: data.snapshot, progress: data.progress, checks: data.checks, next: data.next,
          comparison: !checkout.snapshot ? 'unknown' : checkout.snapshot === data.snapshot ? 'matched' : 'changed',
        }))});
    }
    if (events.length ? data.checkpoint !== digest(events.at(-1)) : !data.intent) return respond('conflict', 1);
    const revision = events.length;
    const record = {version: 1, key, id, revision, created: Date.now(), data};
    const bytes = JSON.stringify({record, checksum: digest(record)});
    if (Buffer.byteLength(bytes) > 32768) return respond('input', 2);
    if (await identity(target) !== key || (await inspectCheckout(target)).snapshot !== data.snapshot) return respond('checkout-changed', 1);
    // One exclusive destination per revision. Two writers cannot both advance it.
    await publishWorkRecord(join(folder, filename(id, revision)), bytes);
    return respond({id, revision, checkpoint: digest(record)});
  } catch (error) {
    return respond(error.code === 'EEXIST' ? 'conflict' : 'unconfirmed-check-history', 1);
  }
}
