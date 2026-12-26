/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import test from 'node:test';
import {stripVTControlCharacters} from 'node:util';
import {listing, pickWork, render, visible} from '../src/resume.mjs';

function row(id, expected, review, target = '/shop') {
  return listing({target, id: String(id), kind: 'request', created: id,
    question: 'Check that product titles generate the correct URL slug.', expected, snapshot: 'old'},
  {checkout: {snapshot: 'now'}, requests: [{id: String(id), review}]});
}
const rows = [row(2, 'Winter Sale'), row(3, 'Summer Sale'), row(1, 'Winter', {state: 'validated', updated: 8})];
const state = {target: '/shop', rows, query: '', filter: 'Active', index: 0};

test('saved work separates historical decisions from current file differences', () => {
  assert.deepEqual(visible(rows, state), [rows[1], rows[0]]);
  assert.deepEqual(visible(rows, {...state, query: 'WINTER slug'}), [rows[0]]);
  assert.deepEqual(visible(rows, {...state, filter: 'Needs attention'}), [rows[2]]);
  assert.deepEqual(visible(rows, {...state, filter: 'Completed'}), []);
  assert.equal(visible(rows, {...state, filter: 'All'})[0], rows[2]);
  assert.equal(visible(rows, {...state, filter: 'All', created: true})[0], rows[1]);
  assert.equal(rows[2].status, 'Accepted');
  assert.equal(rows[2].files, 'Changed');
});

test('changed reviews and incomplete histories need attention without reclassifying drafts', () => {
  const current = {...rows[2], files: 'Unchanged'};
  const held = {...row(4, 'held', {state: 'hold'}), files: 'Unchanged'};
  const pending = row(5, 'pending', {state: 'in-progress'});
  const unknown = {...row(6, 'unknown', {state: 'validated'}), files: 'Unknown'};
  const mixed = [current, held, pending, unknown, rows[0]];
  assert.deepEqual(visible(mixed, state), [rows[0]]);
  assert.deepEqual(visible(mixed, {...state, filter: 'Needs attention'}), [unknown, pending, held]);
  assert.deepEqual(visible(mixed, {...state, filter: 'Completed'}), [current]);
  assert.equal(visible(mixed, {...state, filter: 'All'}).length, mixed.length);
});

test('crowded lists scroll with the selection and retain labels without color', () => {
  const many = {...state, rows: Array.from({length: 80}, (_, i) => row(i, 'Item ' + i)), index: 74};
  const plain = render(many, 80, 24, false, 90000);
  const color = render(many, 80, 24, true, 90000);
  assert.notEqual(plain, color);
  assert.equal(stripVTControlCharacters(color), plain);
  assert.match(plain, /› 1m ago +Product titles/);
  assert.match(plain, /Item 5/);
  assert.match(plain, /Files changed/);
  assert.match(plain, /Review request/);
  assert.match(plain, /Expected/);
  assert.doesNotMatch(plain, /1\/1\/1970|Status +Files/);
  const wide = render(many, 180, 24, false, 90000);
  assert.ok(wide.split('\r\n').every(line => line.length <= 94));
  const hidden = render({...many, hidden: true}, 80, 24, false, 90000);
  assert.doesNotMatch(hidden, /Review request|Expected/);
  assert.ok(hidden.match(/Product titles/g).length > plain.match(/Product titles/g).length);
  assert.ok(plain.split('\r\n').length <= 24);
  for (const width of [35, 42, 60, 80, 160]) {
    const screen = render({...state, filter: 'Needs attention'}, width, 18, false);
    assert.match(screen, /Changed|Files changed/);
    assert.doesNotMatch(screen, /Accepted/);
    const changed = render({...state, filter: 'Needs attention', rows: [{...rows[2], impact: 'Recheck needed'}]}, width, 18, false);
    assert.match(changed, /Recheck/);
    assert.doesNotMatch(changed, /Accepted/);
    const current = render({...state, filter: 'Completed', rows: [{...rows[2], files: 'Unchanged'}]}, width, 18, false);
    assert.match(current, /Accepted/);
    assert.ok(screen.split('\r\n').every(line => line.length < width));
  }
  assert.doesNotMatch(render({...state, target: '/bad\x1b[31m'}, 45, 20, false), /\x1b/);
});

test('picker reads other projects only on demand, selects the right note and restores terminal state', async () => {
  const stdin = new PassThrough();
  stdin.isRaw = false;
  stdin.setRawMode = raw => { stdin.isRaw = raw; };
  const stdout = new PassThrough();
  let frame = '';
  stdout.on('data', chunk => { frame = chunk.toString(); });
  const other = row(7, 'catalog item', null, '/other');
  let reads = 0;
  const open = () => pickWork('/shop', rows, async () => { reads++; return [other]; }, {stdin, stdout});
  const first = open();
  stdin.write('\x0f');
  await new Promise(resolve => setImmediate(resolve));
  assert.match(frame, /Show preview/);
  stdin.write('\x0f');
  await new Promise(resolve => setImmediate(resolve));
  assert.match(frame, /Hide preview/);
  stdin.write('winter\r');
  assert.equal(await first, rows[0].note);
  assert.equal(reads, 0);
  const second = open();
  stdin.write('\x10');
  await new Promise(resolve => setImmediate(resolve));
  stdin.write('catalog\r');
  assert.equal(await second, other.note);
  assert.equal(reads, 1);
  const third = open();
  stdin.write('\t\r');
  assert.equal(await third, rows[2].note);
  const last = open();
  stdin.write('\x03');
  assert.equal(await last, 'exit');
  assert.equal(stdin.isRaw, false);
  assert.equal(stdout.listenerCount('resize'), 0);
});
