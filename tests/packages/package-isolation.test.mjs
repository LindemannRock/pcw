/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {readFile, stat} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {
  PACKAGES,
  validatePackageIsolationInventory,
} from './package-isolation.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));

test('package-isolation inventory exactly matches every workspace once', () => {
  assert.doesNotThrow(() => validatePackageIsolationInventory(manifest.workspaces, PACKAGES));
  assert.equal(PACKAGES.length, manifest.workspaces.length);
  assert.equal(PACKAGES.length, 26);
});

test('package-isolation inventory rejects missing and non-workspace directories', () => {
  assert.throws(
    () => validatePackageIsolationInventory(manifest.workspaces, PACKAGES.slice(1)),
    /must exactly match/u,
  );
  assert.throws(
    () => validatePackageIsolationInventory(manifest.workspaces, [
      ...PACKAGES,
      {directory: 'packages/product/not-a-workspace', name: '@proof-carrying-workflows/not-a-workspace'},
    ]),
    /must exactly match/u,
  );
});

test('package-isolation inventory rejects duplicate workspace directories', () => {
  assert.throws(
    () => validatePackageIsolationInventory([...manifest.workspaces, manifest.workspaces[0]], PACKAGES),
    /workspaces contain duplicate directories/u,
  );
  assert.throws(
    () => validatePackageIsolationInventory(manifest.workspaces, [
      ...PACKAGES.slice(0, -1),
      {...PACKAGES.at(-1), directory: PACKAGES[0].directory},
    ]),
    /inventory contains duplicate directories/u,
  );
});

test('package-isolation inventory rejects duplicate package names', () => {
  assert.throws(
    () => validatePackageIsolationInventory(manifest.workspaces, [
      ...PACKAGES.slice(0, -1),
      {...PACKAGES.at(-1), name: PACKAGES[0].name},
    ]),
    /inventory contains duplicate package names/u,
  );
});

test('every declared package binary is executable at source', async () => {
  for (const packageDefinition of PACKAGES) {
    const packageRoot = resolve(root, packageDefinition.directory);
    const packageManifest = JSON.parse(await readFile(resolve(packageRoot, 'package.json'), 'utf8'));
    const declaredBins = typeof packageManifest.bin === 'string'
      ? [packageManifest.bin]
      : Object.values(packageManifest.bin ?? {});

    for (const binaryPath of declaredBins) {
      const binaryStat = await stat(resolve(packageRoot, binaryPath));
      assert.notEqual(
        binaryStat.mode & 0o111,
        0,
        `${packageDefinition.name} binary ${binaryPath} must be executable at source`,
      );
    }
  }
});
