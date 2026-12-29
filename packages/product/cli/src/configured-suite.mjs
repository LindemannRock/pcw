/** @copyright Copyright (c) 2026 LindemannRock */
import {lstat, realpath} from 'node:fs/promises';
import {basename, resolve} from 'node:path';
import {SuiteStoreError} from '@lindemannrock/pcw-suite-store';
import {addMapping, readObject} from './discover.mjs';
import {directory} from './notebook.mjs';
import {report} from './status-cli.mjs';

const exact = (value, keys) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value);
const digest = value => typeof value === 'string' && /^sha256:[0-9a-f]{64}$/u.test(value);
const missing = error => { if (error.code !== 'ENOENT') throw error; return null; };

async function physical(path) {
  if (typeof path !== 'string' || resolve(path) !== path || await realpath(path) !== path) throw Error();
  return path;
}

// A shared checkout can name a suite but cannot supply trusted pins or select
// a file outside the checkout. Only the user's private binding supplies paths.
export async function configuredSuite(target, project, config) {
  const hold = (reason, nextAction, extra = {}) => ({status: 'hold', reason, nextAction, ...extra});
  if (!config?.suite) return;
  if (project.installation.status !== 'valid' || !project.checkout.snapshot) {
    return hold('setup-required', project.nextAction);
  }
  const reconnect = 'Reconnect the existing suite using its approved requirements and independent checkpoint. Do not start a new history.';
  let file;
  let inputs;
  try {
    const path = await directory(false, target) + '.suite.json';
    file = basename(path);
    const info = await lstat(path).catch(missing);
    if (!info) return hold('binding-missing', reconnect, {bindingFile: file});
    if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid() || (info.mode & 0o077)) throw Error();
    const data = await readObject(path);
    const fields = ['version', 'suite', 'store', 'requirements', 'approved', 'checkpoint', 'targets'];
    if (Object.hasOwn(data, 'workspace')) {
      if (data.workspace !== true) throw Error();
      fields.push('workspace');
    }
    if (Object.hasOwn(data, 'skipManifestReview')) fields.push('skipManifestReview');
    if (Object.hasOwn(data, 'manifestReview')) fields.push('manifestReview');
    if (!exact(data, fields) || (data.manifestReview !== undefined && typeof data.manifestReview !== 'boolean') ||
        data.version !== 1 || data.suite !== config.suite || !digest(data.approved) || !digest(data.checkpoint) ||
        !data.targets || typeof data.targets !== 'object' || Array.isArray(data.targets)) throw Error();
    const roots = new Map();
    const mappings = [];
    for (const [key, value] of Object.entries(data.targets)) {
      if (!id(key)) throw Error();
      const mapping = key + '=' + await physical(value);
      addMapping(roots, mapping);
      if (data.manifestReview !== false) mappings.push(mapping);
    }
    if (!roots.size) throw Error();
    const skipped = data.skipManifestReview;
    if (skipped !== undefined && (!Array.isArray(skipped) || !skipped.length || data.manifestReview === false ||
        new Set(skipped).size !== skipped.length || skipped.length >= roots.size || skipped.some(key => !roots.has(key)))) throw Error();
    inputs = {workspace: data.workspace, skipped, storePath: await physical(data.store), requirements: await physical(data.requirements),
      approved: data.approved, checkpoint: data.checkpoint, roots, mappings};
  } catch {
    return hold('binding-unavailable', reconnect, file ? {bindingFile: file} : {});
  }
  try {
    const result = await report(inputs);
    const key = [...inputs.roots].find(([, path]) => path === target)?.[0];
    const role = result.details.some(row => row.targetId === key) ? 'subject'
      : result.details.some(row => row.dependencies.some(dep => dep.targetId === key)) ? 'dependency' : 'workspace';
    const selectedTarget = {role, ...(key && {targetId: key})};
    const outside = role === 'workspace' && !inputs.workspace;
    const ready = !outside && result.liveTargets === 'matched' && result.dependencyReview?.status !== 'hold' &&
      result.evaluation.status === 'current';
    return {...result, selectedTarget, ...(outside && {reason: 'outside-scope',
      nextAction: 'Selected checkout not covered. Verify the target mapping or explicitly designate a review workspace.'}),
      dependencyReview: result.dependencyReview ?? {status: 'unchecked'},
      status: ready ? 'current' : 'hold', suite: config.suite};
  } catch (error) {
    if (error instanceof SuiteStoreError && error.code.startsWith('discover.')) {
      return hold(error.code, 'Check the mapped npm or Composer manifests. For other project types, confirm the scope before disabling manifest review.');
    }
    return hold(error instanceof SuiteStoreError ? error.code : 'inspection-failed',
      'Verify the original suite, approved requirements and published checkpoint before continuing.');
  }
}
