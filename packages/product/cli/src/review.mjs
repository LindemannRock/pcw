/** @copyright Copyright (c) 2026 LindemannRock */
import {constants} from 'node:fs';
import {lstat, mkdir, open, readFile, realpath} from 'node:fs/promises';
import {join, resolve, sep} from 'node:path';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {beginRun, computeAuthorityDigest, startRun, submitRun, validateRun} from '@proof-carrying-workflows/orchestrator';
import {inspectRunHandoff} from '@proof-carrying-workflows/orchestrator/inspection';
import {directory, identity, notebook, ownerName, reviewMarker} from './notebook.mjs';
import {digestBytes} from './distribution.mjs';
import {validateInstallation} from './installation.mjs';
import {inspectCheckout} from '@proof-carrying-workflows/suite-store/tracking';

const bytes = value => Buffer.from(stableStringify(value));
const id = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const permission = 'Read-only review of this request. No edits, publication or deployments.';
const requireMatch = ok => { if (!ok) throw Error('review.conflict'); };

async function location(note, create = false) {
  requireMatch(/^[a-f0-9-]{36}$/u.test(note.id));
  const path = (await directory(create, note.target)) + '.review-' + note.id;
  for (const target of [process.cwd(), note.target]) {
    requireMatch(path !== target && !path.startsWith(target + sep));
  }
  return path;
}

async function read(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    requireMatch(info.isFile() && info.size <= 65536 && await realpath(path) === path);
    return await file.readFile();
  } finally { await file.close(); }
}

async function save(path, data) {
  const file = await open(path, 'wx', 0o600);
  try { await file.writeFile(bytes(data)); } finally { await file.close(); }
}

function scopeFor(note, owner) {
  const {question, expected, key, snapshot, id: request} = note;
  return {request, question, expected, key, snapshot, owner, permission, ...(note.files && {files: note.files})};
}

function envelope(scope, installation) {
  return {format: 'proof-carrying-workflows.run-authority', version: '1', id: 'owner-' + scope.request,
    workflowId: 'review', profileId: installation.profileId, profileDigest: installation.profileDigest,
    baselineSnapshot: scope.snapshot, domainAuthorityDigest: digestBytes(bytes(scope))};
}

async function artifact(storePath, digest) {
  if (!digest) return null;
  const data = await read(join(storePath, 'objects', digest.slice(7)));
  requireMatch(digestBytes(data) === digest);
  const value = JSON.parse(data);
  requireMatch(typeof value === 'string' && value.trim() && value.length <= 4096);
  return value;
}

// The request is a pointer, never authority. Verify the owner's separate scope,
// the actual event chain and its retained head before exposing another action.
export async function reviewFor(note, installation) {
  try {
    const path = await location(note);
    const info = await lstat(path).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    const expected = await reviewMarker(note);
    if (!info && !expected) return null;
    requireMatch(info && expected);
    requireMatch(info.isDirectory() && info.uid === process.getuid() && !(info.mode & 0o077) && await realpath(path) === path);
    const scope = JSON.parse(await read(join(path, 'scope.json')));
    requireMatch(ownerName(scope.owner) &&
      stableStringify(scope) === stableStringify(scopeFor(note, scope.owner)));
    const storePath = join(path, 'history');
    const {runId} = JSON.parse(await read(join(path, '1.json')));
    const run = await inspectRunHandoff({storePath, runId, expectedScopeDigest: digestBytes(bytes(scope))});
    requireMatch(computeAuthorityDigest(envelope(scope, installation)) === run.authorityDigest);
    const head = JSON.parse(await read(join(path, run.eventCount + '.json')));
    requireMatch(head.runId === runId && head.headEventDigest === run.headEventDigest);
    await lstat(join(path, (run.eventCount + 1) + '.json')).then(() => requireMatch(false), error => requireMatch(error.code === 'ENOENT'));
    // Local display time only, never evidence of when approval was granted.
    const updated = Math.floor((await lstat(join(path, run.eventCount + '.json'))).mtimeMs);
    return {...run, updated, owner: scope.owner, result: await artifact(storePath, run.resultDigest),
      report: await artifact(storePath, run.reportDigest)};
  } catch {
    return {state: 'hold'};
  }
}

export async function recordReview(note, previous, input) {
  const {actor, evidence, decision} = input;
  requireMatch(input.action === 'approve' ? ownerName(actor) : typeof actor === 'string' && id.test(actor));
  const installation = await validateInstallation({projectPath: '.'});
  const current = (await notebook(note.target)).notes.find(item => item.id === note.id);
  requireMatch(current?.kind === 'request' && stableStringify(current) === stableStringify(note) &&
    await identity(note.target) === note.key);
  const path = await location(note, true);
  const storePath = join(path, 'history');
  const run = await reviewFor(note, installation);
  requireMatch(run?.state !== 'hold' && run?.headEventDigest === previous?.headEventDigest);
  const checkout = await inspectCheckout(note.target);
  requireMatch(!checkout.changeCount && checkout.snapshot === note.snapshot);
  let next;
  if (!run) {
    requireMatch(input.action === 'approve');
    const scope = scopeFor(note, actor);
    const profile = JSON.parse(await readFile(resolve('.pcw/profile.json'), 'utf8'));
    await reviewMarker(note, true);
    await mkdir(path, {mode: 0o700});
    await save(join(path, 'scope.json'), scope);
    next = await startRun({profile, workflowId: 'review', targetPath: note.target,
      authority: envelope(scope, installation), storePath});
  } else {
    const common = {storePath, runId: run.runId};
    if (input.action === 'begin') {
      next = await beginRun({...common, implementer: actor});
    } else {
      requireMatch(typeof evidence === 'string' && evidence.trim() && evidence.length <= 4096);
      if (input.action === 'submit') {
        next = await submitRun({...common, implementer: actor, resultBytes: bytes(evidence)});
      } else {
        requireMatch(input.action === 'validate' && actor.toLowerCase() !== run.implementer.toLowerCase());
        next = await validateRun({...common, validator: actor, decision, reportBytes: bytes(evidence)});
      }
    }
  }
  await save(join(path, next.eventCount + '.json'), {runId: next.runId, headEventDigest: next.headEventDigest});
}

export const stages = {
  'externally-authorized': ['Scope approved', 'begin', 'Begin the read-only review'],
  'in-progress': ['Review in progress', 'submit', 'Record findings and evidence'],
  'awaiting-validation': ['Independent check needed', 'validate', 'Record an independent decision'],
  'validated': ['Accepted by the validator'],
  'validation-rejected': ['Rejected by the validator'],
  hold: ['Review history incomplete or changed. Stop and recover the original records.'],
};
