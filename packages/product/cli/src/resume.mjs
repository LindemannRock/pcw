/** @copyright Copyright (c) 2026 LindemannRock */
import {emitKeypressEvents} from 'node:readline';
import {PassThrough} from 'node:stream';
import {basename} from 'node:path';

const states = {
  'externally-authorized': ['Approved', 36],
  'in-progress': ['In progress', 36],
  'awaiting-validation': ['Needs check', 33],
  validated: ['Accepted', 32],
  'validation-rejected': ['Rejected', 31],
  hold: ['On hold', 31],
};
const filters = ['Active', 'Needs attention', 'Completed', 'All'];
const clean = text => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');

export function listing(note, report) {
  const review = report.requests.find(item => item.id === note.id)?.review;
  const confirmed = {met: ['Met · confirmed', 32], failed: ['Failed · confirmed', 31],
    inconclusive: ['Inconclusive', 33], untested: ['Not tested', 33], unknown: ['Outcome unknown', 33]};
  const [status, color] = (review?.state === 'validated' && review.outcome ? confirmed[review.outcome] :
    review?.state === 'awaiting-validation' && review.outcome ? [review.outcome + ' · unverified', 33] : states[review?.state]) ?? [note.kind === 'run' ? 'Handoff' : 'Request', 39];
  const question = note.question || 'Review ' + (note.line.split(' --run ')[1]?.split(' ')[0] || note.id);
  const short = question.replace(/^(?:please )?(?:check|verify|confirm) (?:that )?/iu, '').replace(/\.$/u, '') || question;
  const title = short.replace(/^./u, letter => letter.toUpperCase());
  const files = !report.checkout.snapshot ? 'Unknown' : report.checkout.snapshot === note.snapshot ? 'Unchanged' : 'Changed';
  return {note, title, status, color, files, attention: review?.state === 'validation-rejected' ||
      (review?.state === 'validated' && review.outcome && review.outcome !== 'met'), reviewState: review?.state, updated: review?.updated ?? note.created,
    completed: ['validated', 'validation-rejected'].includes(review?.state),
    search: [question, note.expected, basename(note.target), status, files, note.id].join(' ').toLowerCase()};
}

function category(row) {
  if (row.attention || row.reviewState === 'hold' || (row.reviewState && row.files !== 'Unchanged')) return 'Needs attention';
  return row.completed ? 'Completed' : 'Active';
}

export function visible(rows, {filter, query, created}) {
  const terms = query.toLowerCase().trim().split(/\s+/u);
  const time = row => created ? row.note.created : row.updated;
  return rows.filter(row => (filter === 'All' || category(row) === filter) &&
    terms.every(term => row.search.includes(term))).sort((a, b) => time(b) - time(a) || a.title.localeCompare(b.title, undefined, {numeric: true}) || a.note.id.localeCompare(b.note.id));
}

function age(ms) {
  if (ms < 0) return 'Future';
  if (ms < 60000) return 'Just now';
  if (ms < 3600000) return Math.floor(ms / 60000) + 'm ago';
  if (ms < 86400000) return Math.floor(ms / 3600000) + 'h ago';
  return Math.floor(ms / 86400000) + 'd ago';
}

// Reserve two cells for wide characters, including emoji, before adding ANSI.
function fit(text, size) {
  let out = '';
  let width = 0;
  for (const char of clean(text)) {
    const cells = char.codePointAt(0) >= 0x2e80 ? 2 : 1;
    if (width + cells > size - 1) return out + '…' + ' '.repeat(size - width - 1);
    out += char;
    width += cells;
  }
  return out + ' '.repeat(size - width);
}

export function render(state, columns, height, color, now = Date.now()) {
  const {rows, index, query, all, linked, target, filter, created, hidden} = state;
  const list = visible(rows, state);
  const selected = list[index];
  const width = Math.max(1, Math.min(94, columns - 1));
  const line = text => fit(text, width).trimEnd();
  const paint = (code, text) => color ? '\x1b[' + code + 'm' + text + '\x1b[0m' : text;
  const rule = paint('2', '─'.repeat(width));
  const roomy = height >= 20;
  const order = created ? 'Created' : 'Updated';
  const heading = all ? 'All connected projects' : basename(target);
  const tabs = (items, current) => items.map(name => name === current ? '[' + name + ']' : name).join('  ');
  const lines = [paint('1;36', line('Saved work · ' + heading + (list.length > 1 ? '   ' + (index + 1) + '/' + list.length : '')))];
  if (roomy) lines.push('');
  const attention = rows.filter(row => category(row) === 'Needs attention').length;
  const statuses = tabs(filters, filter).replace('Needs attention', 'Needs attention' + (attention ? ' (' + attention + ')' : ''));
  const controls = statuses + '   Sort: ' + tabs(['Updated', 'Created'], order);
  const compact = filter + (attention && filter !== 'Needs attention' ? ' · ' + attention + (attention === 1 ? ' needs attention' : ' need attention') : '');
  lines.push(line(controls.length <= width ? controls : statuses.length <= width ? statuses : compact));
  if (controls.length > width && roomy) lines.push(line('Sort: ' + order));
  if (roomy) lines.push('');
  lines.push(query ? line('Search: ' + query) : paint('2', line('Type to search…')));
  if (roomy) lines.push('');

  const footer = [rule];
  const actions = ['↑↓ Move', 'Enter Open', 'Tab Filter', '←→ Sort', 'Esc Back', 'Ctrl+C Exit'];
  if (linked) actions.push(all ? 'Ctrl+P Current project' : 'Ctrl+P All projects');
  if (height >= 14) actions.push(hidden ? 'Ctrl+O Show preview' : 'Ctrl+O Hide preview');
  if (query) actions.push('Ctrl+U Clear');
  let keys = '';
  for (const action of actions) {
    if (keys && keys.length + action.length + 4 > width) {
      footer.push(line(keys));
      keys = '';
    }
    keys += (keys ? '   ' : '') + action;
  }
  footer.push(line(keys));

  const preview = [];
  if (selected && !hidden && height >= 14) {
    const {note, status, files} = selected;
    const label = selected.reviewState === 'validated' && files !== 'Unchanged' ? 'Past review' : status === 'Request' ? 'Review request' : status === 'Handoff' ? 'Saved handoff' : 'Review · ' + status;
    preview.push(rule, paint('1', line('  ' + label + (selected.versions > 1 ? ' · ' + selected.versions + ' versions' : ''))), line('  ' + (note.question || selected.title)));
    if (note.expected) {
      if (roomy) preview.push('');
      preview.push(paint('1', line('  Expected')), line('  ' + note.expected));
    }
    if (all) preview.push(paint('2', line('  ' + note.target)));
    if (roomy) preview.push('');
    preview.push(files === 'Changed' ? paint(33, line('  ⚠ Files changed · ' + (selected.impact ?? 'Scope unknown') + ' · Open to see changes')) :
      files === 'Unknown' ? paint(33, line('  Cannot check the project files.')) :
      paint('2', line('  Files unchanged since this was saved.')));
  }
  const available = height - lines.length - footer.length;
  if (preview.length >= available) {
    const message = preview.at(-1);
    preview.length = 0;
    if (message && available >= 3) preview.push(rule, message);
  }
  const page = Math.max(1, available - preview.length);
  const start = Math.max(0, Math.min(index - Math.floor(page / 2), list.length - page));
  const window = list.slice(start, start + page);
  const badges = window.map(({files, status, impact, versions, reviewState}) => {
    const change = files === 'Changed' ? impact ?? 'Files changed' : files === 'Unknown' ? 'Files unknown' : '';
    const label = change && reviewState !== 'validated' && status !== 'Request' ? status + ' · ' + change : change || status;
    return label + (versions > 1 ? ' · ' + versions + ' versions' : '');
  });
  const badgeWidth = Math.max(0, ...badges.map(label => label.length));
  const titleSize = Math.min(56, width - 15 - badgeWidth);
  for (const [i, row] of window.entries()) {
    const active = row === selected;
    const when = age(now - (created ? row.note.created : row.updated));
    const title = (all ? basename(row.note.target) + ' / ' : '') + row.title;
    const prefix = (active ? '› ' : '  ') + when.padEnd(10);
    const badge = badges[i];
    const tone = row.files !== 'Unchanged' ? 33 : row.color;
    if (titleSize < 12) {
      const compact = row.files === 'Unchanged' ? row.status : row.impact === 'Recheck needed' ? 'Recheck' : row.files;
      const space = width - compact.length - 4;
      const short = space >= 6 ? (active ? '› ' : '  ') + fit(title, space) + '  ' + compact : line(prefix + title);
      lines.push(active ? paint('1;7;36', short) : short);
    } else {
      const body = prefix + fit(title, titleSize) + '  ';
      lines.push(active ? paint('1;7;36', body + badge.padEnd(badgeWidth)) : body + paint(tone, badge));
    }
  }
  if (!selected) {
    const other = visible(rows, {...state, filter: 'All'}).length;
    lines.push(line(other ? 'Found in another status. Press Tab to switch.' : 'No matches in this view.'));
    if (linked && !all) lines.push(line('Ctrl+P searches connected projects.'));
  }
  return [...lines, ...preview, ...footer].slice(0, height).join('\r\n');
}

export async function pickWork(target, rows, loadOthers, {stdin, stdout}, position = {}) {
  const state = {target, rows, hidden: position.hidden, linked: !!loadOthers, all: false, filter: 'Active', created: false, query: '', index: 0};
  if (rows.length) state.filter = filters.find(filter => rows.some(row => category(row) === filter));
  if (position.target === target) {
    const prior = rows.find(row => row.note.id === position.id);
    if (prior) {
      state.created = position.created;
      state.query = position.query;
      state.filter = position.filter;
      if (!visible(rows, state).includes(prior)) state.filter = category(prior);
      if (!visible(rows, state).includes(prior)) state.query = '';
      state.index = visible(rows, state).indexOf(prior);
    }
  }
  const keys = new PassThrough();
  emitKeypressEvents(keys);
  const raw = stdin.isRaw;
  const draw = () => stdout.write('\x1b[H\x1b[2J' + render(state, stdout.columns || 80, stdout.rows || 24, !process.env.NO_COLOR));
  let others;
  let loading = false;
  try {
    stdout.write('\x1b[?1049h\x1b[?25l');
    stdout.on('resize', draw);
    stdin.setRawMode(true);
    return await new Promise((finish, reject) => {
      keys.on('keypress', async (char, key) => {
        try {
          if (key.ctrl && key.name === 'c') return finish('exit');
          if (key.name === 'escape') return finish('back');
          if (loading) return;
          const list = visible(state.rows, state);
          const index = state.index;
          if (key.name === 'return') {
            if (list[index]) {
              const {note} = list[index];
              Object.assign(position, {id: note.id, target: note.target, filter: state.filter, created: state.created, query: state.query});
              finish(note);
            }
            return;
          }
          if (key.ctrl && key.name === 'o') {
            position.hidden = state.hidden = !state.hidden;
          } else if (key.name === 'up' || key.name === 'down') {
            state.index = Math.max(0, Math.min(list.length - 1, index + (key.name === 'up' ? -1 : 1)));
          } else {
            if (key.ctrl && key.name === 'p' && loadOthers) {
              if (!others) {
                loading = true;
                stdout.write('\x1b[H\x1b[2JReading connected projects…');
                others = await loadOthers();
                loading = false;
                if (keys.destroyed) return;
              }
              state.all = !state.all;
              state.rows = state.all ? [...rows, ...others] : rows;
            } else if (key.name === 'tab') state.filter = filters[(filters.indexOf(state.filter) + 1) % filters.length];
            else if (['left', 'right'].includes(key.name)) state.created = !state.created;
            else if (key.ctrl && key.name === 'u') state.query = '';
            else if (key.name === 'backspace') state.query = Array.from(state.query).slice(0, -1).join('');
            else if (char && !key.ctrl && !key.meta && clean(char) === char && state.query.length < 128) state.query += char;
            else return;
            state.index = 0;
          }
          draw();
        } catch (error) { reject(error); }
      });
      keys.on('end', () => finish('exit'));
      stdin.pipe(keys);
      draw();
    });
  } finally {
    stdin.unpipe(keys);
    keys.destroy();
    stdin.setRawMode(raw);
    stdin.pause();
    stdout.off('resize', draw);
    stdout.write('\x1b[?25h\x1b[?1049l');
  }
}
