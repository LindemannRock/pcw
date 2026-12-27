/** @copyright Copyright (c) 2026 LindemannRock */
import {lstat, realpath} from 'node:fs/promises';
import {homedir} from 'node:os';
import {isAbsolute, join, resolve} from 'node:path';
import {readObject} from './discover.mjs';

const name = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/u.test(value);
const relative = path => typeof path === 'string' && path.split('/').every(part =>
  /^[a-zA-Z0-9._-]+$/u.test(part) && part !== '.' && part !== '..' && part !== '.git');
const map = value => value && typeof value === 'object' && !Array.isArray(value);
function requireValid(condition) { if (!condition) throw Error('Invalid guidance configuration'); }
function fields(data, keys) {
  requireValid(data.version === 1 && Object.keys(data).every(key => key === 'version' || keys.includes(key)));
}
function entries(value, valid) {
  if (value === undefined) return [];
  requireValid(map(value));
  const pairs = Object.entries(value);
  requireValid(pairs.length > 0 && pairs.length <= 64 && pairs.every(([key, item]) => name(key) && valid(item)));
  return pairs;
}
const reference = value => typeof value === 'string' && value.split(':').length === 2 && value.split(':').every(name);

export async function projectConfig(target) {
  const root = join(resolve(target), '.pcw');
  const entry = await lstat(root).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (!entry) return;
  requireValid(entry.isDirectory() && await realpath(root) === root);
  const data = await readObject(join(root, 'config.json'), true);
  if (!data) return;
  fields(data, ['suite', 'sources', 'workflows', 'profile', 'records']);
  requireValid(Object.keys(data).length > 1);
  if (data.suite !== undefined) requireValid(typeof data.suite === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(data.suite));
  entries(data.sources, relative);
  entries(data.workflows, reference);
  if (data.profile !== undefined) requireValid(reference(data.profile));
  if (data.records !== undefined) requireValid(map(data.records) && Object.keys(data.records).length === 1 && relative(data.records.root));
  return data;
}

// Only selected aliases are looked up. A source declares documents, never code or authority.
export async function guidanceFor(target, config, home = homedir()) {
  if (!config?.workflows && !config?.profile && !config?.records) return;
  const selections = Object.entries(config.workflows ?? {}).map(([task, ref]) => ['workflows', task, ref]);
  if (config.profile) selections.push(['profiles', 'profile', config.profile]);
  const documents = [];
  const manifests = new Map();
  let registry;
  for (const [kind, task, ref] of selections) {
    const [alias, key] = ref.split(':');
    const local = Object.hasOwn(config.sources ?? {}, alias);
    try {
      if (!manifests.has(alias)) {
        let root;
        if (local) root = resolve(target, config.sources[alias]);
        else {
          if (!registry) {
            const user = await readObject(join(home, '.pcw/sources.json'));
            fields(user, ['sources']);
            registry = new Map(entries(user.sources, path => typeof path === 'string' && isAbsolute(path) && path === resolve(path)));
          }
          root = registry.get(alias);
          requireValid(root);
        }
        const source = await readObject(join(root, 'pcw-source.json'));
        fields(source, ['workflows', 'profiles']);
        manifests.set(alias, {root, workflows: new Map(entries(source.workflows, relative)),
          profiles: new Map(entries(source.profiles, relative))});
      }
      const source = manifests.get(alias);
      const path = source[kind].get(key);
      requireValid(path?.endsWith('.md'));
      const file = join(source.root, path);
      requireValid(await realpath(file) === file && (await lstat(file)).isFile());
      documents.push({kind, task, ref, location: local ? 'project' : 'user', path: local ? join(config.sources[alias], path) : path});
    } catch {
      return {status: 'hold', ref, nextAction: 'Check the source mapping and Markdown entry for ' + ref + ' before using its guidance.'};
    }
  }
  return {status: 'available', documents, ...(config.records ? {records: config.records} : {})};
}
