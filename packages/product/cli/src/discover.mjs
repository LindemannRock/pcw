/** @copyright Copyright (c) 2026 LindemannRock */
import {constants} from 'node:fs';
import {lstat, open, realpath} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {compareStrings, matchesPathSelector, stableStringify} from '@lindemannrock/pcw-kernel';
import {SuiteStoreError, validateDependency} from '@lindemannrock/pcw-suite-store';

const manifests = new Map([
  ['package.json', ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']],
  ['composer.json', ['require', 'require-dev']],
]);
const maxBytes = 2 * 1024 * 1024;
export const usage = 'Usage: pcw discover --target DIR [--candidate ID=DIR ...] [--scope FILE] [--json]\nInspect declared npm and Composer dependencies without changing review scope.\n';
const advisory = 'Advisory only. Direct manifest declarations, not resolved versions, code imports or proof of coverage.';
const validId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function check(condition, code = 'discover.usage') {
  if (!condition) throw new SuiteStoreError(code);
}

export async function readObject(path, optional = false) {
  const stats = await lstat(path).catch(error => {
    if (optional && error.code === 'ENOENT') return null;
    throw new SuiteStoreError('discover.unreadable');
  });
  if (!stats) return null;
  check(stats.isFile() && stats.size <= maxBytes && await realpath(path) === path, 'discover.unsafe-file');
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = await handle.stat();
    check(opened.isFile() && opened.dev === stats.dev && opened.ino === stats.ino, 'discover.unsafe-file');
    const buffer = Buffer.alloc(maxBytes + 1);
    let length = 0;
    while (length <= maxBytes) {
      const {bytesRead} = await handle.read(buffer, length, buffer.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    const after = await handle.stat();
    check(length <= maxBytes && length === after.size && stats.mtimeMs === after.mtimeMs, 'discover.unsafe-file');
    try {
      const text = new TextDecoder('utf-8', {fatal: true}).decode(buffer.subarray(0, length));
      return parseObject(text);
    } catch {
      throw new SuiteStoreError('discover.invalid-json');
    }
  } finally { await handle.close(); }
}

export function parseObject(text) {
  const value = JSON.parse(text);
  if (!object(value)) throw new Error();
  // JSON.parse already validated syntax. Each colon outside a string is
  // one property. Duplicate names collapse on parse, reducing this count.
  let keys = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    if (quoted && text[i] === '\\') i++;
    else if (text[i] === '"') quoted = !quoted;
    else if (!quoted && text[i] === ':') keys++;
  }
  const stack = [value];
  while (stack.length) {
    const item = stack.pop();
    if (!Array.isArray(item)) keys -= Object.keys(item).length;
    for (const child of Object.values(item)) {
      if (child !== null && typeof child === 'object') stack.push(child);
    }
  }
  if (keys !== 0) throw new Error();
  return value;
}

export function addMapping(candidates, value) {
  const at = value.indexOf('=');
  const id = value.slice(0, at);
  check(at > 0 && at < value.length - 1 && validId(id) && !candidates.has(id) && candidates.size < 32);
  candidates.set(id, resolve(value.slice(at + 1)));
}

function parse(args) {
  const flags = new Map();
  const candidates = new Map();
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    check(['--target', '--candidate', '--scope', '--json'].includes(key) && !flags.has(key));
    if (key === '--json') { flags.set(key, true); continue; }
    const value = args[++i];
    check(value && !value.startsWith('--'));
    if (key !== '--candidate') { flags.set(key, resolve(value)); continue; }
    addMapping(candidates, value);
  }
  check(flags.has('--target'));
  return {target: flags.get('--target'), scope: flags.get('--scope'), candidates};
}

async function packages(directory) {
  try {
    return await readPackages(directory);
  } catch (error) {
    if (error instanceof SuiteStoreError) throw error;
    throw new SuiteStoreError('discover.unreadable');
  }
}

async function readPackages(directory) {
  check(await realpath(directory) === directory && (await lstat(directory)).isDirectory(), 'discover.unsafe-root');
  const files = new Map();
  for (const file of manifests.keys()) {
    const value = await readObject(join(directory, file), true);
    if (value) files.set(file, value);
  }
  check(files.size, 'discover.no-manifest');
  return files;
}

function validName(name) {
  return typeof name === 'string' && name.length <= 214 &&
    /^(?:@?[a-z0-9_.-]+\/)?[a-z0-9_.-]+$/iu.test(name);
}

async function discover({target, scope, candidates}) {
  const files = await packages(target);
  const declared = new Map();
  let subject = null;
  if (scope) {
    const record = await readObject(scope);
    subject = record.targetId;
    check(validId(subject) && Array.isArray(record.dependencies), 'discover.invalid-scope');
    for (const dep of record.dependencies) {
      check(!declared.has(dep?.targetId), 'discover.invalid-scope');
      declared.set(validateDependency(dep).targetId, dep.selectors);
    }
    check(declared.has(subject), 'discover.invalid-scope');
  }
  const names = new Map();
  const roots = new Set([target]);
  for (const [id, root] of candidates) {
    check(!roots.has(root) && id !== subject, 'discover.exclude-subject-and-duplicate-roots');
    roots.add(root);
    indexNames(names, id, await packages(root), true);
  }
  return inspect(files, names, subject, declared);
}

function indexNames(names, id, files, required) {
  let named = false;
  for (const [file, manifest] of files) {
    if (manifest.name === undefined) continue;
    check(validName(manifest.name), 'discover.invalid-name');
    const key = file + ':' + manifest.name;
    const ids = names.get(key) ?? [];
    ids.push(id);
    names.set(key, ids.sort(compareStrings));
    named = true;
  }
  check(!required || named, 'discover.unnamed-candidate');
}

// Read each explicitly mapped root once. Evaluate every claim separately:
// the same package may be in scope for one claim and absent for another.
export async function reviewDependencies(mappings, details, skipped = []) {
  const roots = new Map();
  const subjects = new Set(details.map(row => row.targetId));
  const files = new Map();
  const names = new Map();
  for (const mapping of mappings) {
    addMapping(roots, mapping);
  }
  check(new Set(roots.values()).size === roots.size, 'status.duplicate-root');
  check([...subjects].every(id => roots.has(id)), 'status.missing-subject');
  for (const [id, root] of roots) {
    if (skipped.includes(id)) continue;
    const manifests = await packages(root);
    if (subjects.has(id)) files.set(id, manifests);
    indexNames(names, id, manifests, !subjects.has(id));
  }
  const reviews = [];
  for (const {targetId, workflowId, claimId, dependencies, basis} of details) {
    if (!basis || skipped.includes(targetId)) continue;
    const declared = new Map();
    for (const {targetId: id, selectors} of dependencies) {
      declared.set(id, [...(declared.get(id) ?? []), ...selectors]);
    }
    const scan = inspect(files.get(targetId), names, targetId, declared);
    const warnings = scan.hints.filter(row => ['possible-omission', 'ambiguous'].includes(row.finding));
    const unmapped = scan.hints.filter(row => row.finding === 'unmapped').length;
    reviews.push({targetId, workflowId, claimId, inputs: scan.inputs, unmapped, warnings});
  }
  const status = reviews.some(row => row.warnings.length) ? 'hold' : 'no-warnings';
  return {status, advisory, ...(skipped.length && {skippedTargets: skipped}), mappedTargets: [...roots.keys()].sort(compareStrings), reviews};
}

function inspect(files, names, subject, declared) {
  const hints = [];
  const inputs = [];
  for (const [file, manifest] of files) {
    inputs.push({file, selected: subject ? declared.get(subject).some(s => matchesPathSelector(s, file)) : null});
    for (const field of manifests.get(file)) {
      if (!Object.hasOwn(manifest, field)) continue;
      const entries = manifest[field];
      check(object(entries) || (file === 'composer.json' && Array.isArray(entries) && !entries.length), 'discover.invalid-dependencies');
      for (const name of Object.keys(entries).sort(compareStrings)) {
        check(validName(name) && typeof entries[name] === 'string', 'discover.invalid-dependencies');
        const matches = (names.get(file + ':' + name) ?? []).filter(id => id !== subject);
        const finding = matches.length === 0 ? 'unmapped' : matches.length > 1 ? 'ambiguous'
          : !subject ? 'candidate' : declared.has(matches[0]) ? 'declared-target' : 'possible-omission';
        hints.push({file, field, name, matches, finding});
      }
    }
  }
  return {advisory, inputs, hints, declaredTargets: [...declared.keys()].sort(compareStrings)};
}

export async function runDiscovery(args, io) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    io.stdout.write(usage);
    return 0;
  }
  const json = args.includes('--json');
  try {
    const result = await discover(parse(args));
    const lines = [advisory];
    for (const item of result.inputs) lines.push(item.file + (item.selected === false ? ': outside subject selectors' : ''));
    if (result.declaredTargets.length) lines.push('Declared targets: ' + result.declaredTargets.join(', '));
    for (const item of result.hints) {
      lines.push(item.file + ' / ' + item.field + ' / ' + item.name + ': ' + item.finding + (item.matches.length ? ' ' + item.matches.join(', ') : ''));
    }
    if (!result.hints.length) lines.push('No direct declarations found in the inspected fields.');
    io.stdout.write(json ? stableStringify({ok: true, result}) : lines.join('\n') + '\n');
    return 0;
  } catch (error) {
    const code = error instanceof SuiteStoreError ? error.code : 'discover.unreadable';
    if (json) io.stdout.write(stableStringify({ok: false, error: {code}}));
    else io.stderr.write('pcw: ' + code + '\n' + usage);
    return 2;
  }
}
