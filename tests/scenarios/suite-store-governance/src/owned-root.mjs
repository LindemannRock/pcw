/** @copyright Copyright (c) 2026 LindemannRock */
import {mkdtemp, realpath, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {isAbsolute, join, relative} from 'node:path';
import {SuiteGovernanceScenarioError} from './errors.mjs';

function contains(parent, child) {
  const relationship = relative(parent, child);
  return relationship === '' || (!relationship.startsWith('..') && !isAbsolute(relationship));
}

export function throwIfAborted(signal) {
  if (signal?.aborted === true) throw new SuiteGovernanceScenarioError('scenario.interrupted', 5);
}

export async function assertExternalTemporaryParent(repositoryPath, temporaryParent = tmpdir()) {
  let repository;
  let parent;
  try {
    [repository, parent] = await Promise.all([realpath(repositoryPath), realpath(temporaryParent)]);
  } catch {
    throw new SuiteGovernanceScenarioError('scenario.temporary-parent-unsafe', 4);
  }
  if (contains(repository, parent)) {
    throw new SuiteGovernanceScenarioError('scenario.target-store-overlap', 4);
  }
  return parent;
}

export async function withOwnedTemporaryRoot({temporaryParent = tmpdir(), signal}, callback) {
  throwIfAborted(signal);
  let root;
  try {
    root = await mkdtemp(join(await realpath(temporaryParent), 'pcw-suite-governance.'));
  } catch {
    throw new SuiteGovernanceScenarioError('scenario.temporary-root-failed', 4);
  }
  let result;
  let failure;
  try {
    result = await callback(root);
    throwIfAborted(signal);
  } catch (error) {
    failure = error;
  }
  try {
    await rm(root, {recursive: true, force: false});
  } catch {
    throw new SuiteGovernanceScenarioError('scenario.cleanup-failed', 5);
  }
  if (failure !== undefined) throw failure;
  return result;
}
