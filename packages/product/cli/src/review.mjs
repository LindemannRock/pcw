/** @copyright Copyright (c) 2026 LindemannRock */
import {constants} from 'node:fs';
import {lstat, mkdir, open, readFile, realpath} from 'node:fs/promises';
import {join, resolve, sep} from 'node:path';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {beginRun, computeAuthorityDigest, startRun, submitRun, validateRun} from '@proof-carrying-workflows/orchestrator';
import {inspectRunHandoff} from '@proof-carrying-workflows/orchestrator/inspection';
import {directory, identity, notebook, ownerName, reviewMarker, versions, withRequestLock, remember, writing} from './notebook.mjs';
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

export const outcomes = {met: 'Met', failed: 'Failed', inconclusive: 'Inconclusive', untested: 'Not tested'};
export function reviewLabel(run) {
  if (run.busy) return 'Write lock present';
  if (run.state === 'validated') {
    if (run.outcome === 'failed') return 'Failure confirmed by the validator';
    if (run.outcome === 'met') return 'Requirement met · confirmed by the validator';
    return (outcomes[run.outcome] ?? 'Outcome unknown') + ' · report confirmed';
  }
  const verdict = stages[run.state][0];
  if (!run.outcome) return verdict;
  return 'Reported behavior: ' + (outcomes[run.outcome] ?? 'Unknown') + ' · ' + verdict;
}

export function stepFor(request, checkout) {
  const run = request.review;
  const step = (role, action, guidance) => ({role, action, guidance});
  if (run?.busy) return step('owner', null, run.reason);
  if (run?.state === 'hold') return step('owner', null, 'Stop and recover the original review records. ' + (run.reason ?? ''));
  if (checkout.status !== 'clean' || request.comparison !== 'matched') {
    return step('owner', checkout.status === 'clean' ? 'refresh' : null,
      'Review what changed. Earlier decisions apply only to the original files.');
  }
  switch (run?.state) {
    case 'externally-authorized': return step('owner', 'begin', 'Assign an investigator for the approved scope.');
    case 'in-progress': return step('investigator', 'submit', 'Check the approved behavior and record the outcome and evidence.');
    case 'awaiting-validation': return step('validator', 'validate', 'Independently repeat the check and assess the report.');
    case 'validation-rejected': return step('owner', 'refresh', 'Discuss the rejection before starting another version.');
    case 'validated':
      if (run.outcome === 'met') return step(null, null, 'No further action for this review. Check other requirements separately.');
      return step('owner', 'refresh', run.outcome === 'failed'
        ? 'The reviewer confirmed a failure. Decide how to address it before making changes.'
        : 'The requirement is unproven. Review the evidence before arranging another check.');
    default: return step('owner', 'approve', 'Check prior work and confirm permission for this read-only scope.');
  }
}

export function checkpoint(note, run) {
  return digestBytes(bytes({note, head: run?.headEventDigest ?? null}));
}

export function decodeResult(value) {
  if (typeof value === 'string') return {outcome: 'unknown', result: value};
  requireMatch(value?.version === 1 && typeof value.outcome === 'string' && Object.hasOwn(outcomes, value.outcome));
  requireMatch(typeof value.evidence === 'string' && value.evidence.trim() && value.evidence.length <= 4096);
  return {outcome: value.outcome, result: value.evidence};
}

async function artifact(storePath, digest, result = false) {
  if (!digest) return null;
  const data = await read(join(storePath, 'objects', digest.slice(7)));
  requireMatch(digestBytes(data) === digest);
  const value = JSON.parse(data);
  if (result && typeof value !== 'string') return decodeResult(value);
  requireMatch(typeof value === 'string' && value.trim() && value.length <= 4096);
  if (result) return decodeResult(value);
  return value;
}

// The request is a pointer, never authority. Verify the owner's separate scope,
// the actual event chain and its retained head before exposing another action.
export async function reviewFor(note, installation) {
  try {
    const value = await readReview(note, installation);
    return await writing(note) ? {state: 'hold', busy: true,
      reason: 'Write lock present. Wait for the writer or verify the abandoned lock before recovery.'} : value;
  } catch { return {state: 'hold', reason: 'Check the private request folder.'}; }
}

async function readReview(note, installation) {
  let reason = 'Check the private history and permissions.';
  try {
    const path = await location(note);
    const info = await lstat(path).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    const expected = await reviewMarker(note);
    if (!info && !expected) return null;
    reason = info ? 'Missing review marker.' : 'Missing external review history.';
    requireMatch(info && expected);
    reason = 'Check the installed profile, scope and private history.';
    requireMatch(info.isDirectory() && info.uid === process.getuid() && !(info.mode & 0o077) && await realpath(path) === path);
    const scope = JSON.parse(await read(join(path, 'scope.json')));
    requireMatch(ownerName(scope.owner) &&
      stableStringify(scope) === stableStringify(scopeFor(note, scope.owner)));
    const storePath = join(path, 'history');
    const {runId} = JSON.parse(await read(join(path, '1.json')));
    const run = await inspectRunHandoff({storePath, runId, expectedScopeDigest: digestBytes(bytes(scope))});
    requireMatch(computeAuthorityDigest(envelope(scope, installation)) === run.authorityDigest);
    reason = 'Check the retained checkpoint against the latest history.';
    const headPath = join(path, run.eventCount + '.json');
    if (!await lstat(headPath).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    })) reason = 'The recorded run lacks its matching checkpoint. Verify the original handoff before recovery.';
    const head = JSON.parse(await read(headPath));
    requireMatch(head.runId === runId && head.headEventDigest === run.headEventDigest);
    await lstat(join(path, (run.eventCount + 1) + '.json')).then(() => requireMatch(false), error => requireMatch(error.code === 'ENOENT'));
    // Local display time only, never evidence of when approval was granted.
    const updated = Math.floor((await lstat(join(path, run.eventCount + '.json'))).mtimeMs);
    reason = 'Check the original evidence and validator report.';
    return {...run, updated, owner: scope.owner, ...await artifact(storePath, run.resultDigest, true),
      report: await artifact(storePath, run.reportDigest)};
  } catch {
    return {state: 'hold', reason};
  }
}

export async function recordReview(note, previous, input) {
  return withRequestLock(note, () => advance(note, previous, input));
}

async function advance(note, previous, input) {
  const {actor, evidence, decision} = input;
  requireMatch(input.action === 'refresh' || (input.action === 'approve' ? ownerName(actor) : typeof actor === 'string' && id.test(actor)));
  const installation = await validateInstallation({projectPath: '.'});
  const current = versions((await notebook(note.target)).notes).find(item => item.latest.id === note.id)?.latest;
  requireMatch(current?.kind === 'request' && stableStringify(current) === stableStringify(note) &&
    await identity(note.target) === note.key);
  const path = await location(note, true);
  const storePath = join(path, 'history');
  const run = await readReview(note, installation);
  requireMatch(run?.state !== 'hold' && run?.headEventDigest === previous?.headEventDigest);
  const checkout = await inspectCheckout(note.target);
  requireMatch(!checkout.changeCount);
  if (input.action === 'refresh') {
    requireMatch(checkout.snapshot === input.snapshot && (checkout.snapshot !== note.snapshot ||
      run?.state === 'validation-rejected' || (run?.state === 'validated' && run.outcome !== 'met')));
    return remember(note.target, input.snapshot, {kind: 'request', previousId: note.id,
      question: note.question, expected: note.expected, ...(input.files && {files: input.files})});
  }
  requireMatch(checkout.snapshot === note.snapshot);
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
      requireMatch(typeof evidence === 'string' && evidence.trim() && evidence.length <= 4096 &&
        !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(evidence.replace(/[\n\r\t]/gu, '')));
      if (input.action === 'submit') {
        requireMatch(typeof input.outcome === 'string' && Object.hasOwn(outcomes, input.outcome));
        next = await submitRun({...common, implementer: actor,
          resultBytes: bytes({version: 1, outcome: input.outcome, evidence})});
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
  'validated': ['Report confirmed by the validator'],
  'validation-rejected': ['Rejected by the validator'],
  hold: ['Review history incomplete or changed. Stop and recover the original records.'],
};
