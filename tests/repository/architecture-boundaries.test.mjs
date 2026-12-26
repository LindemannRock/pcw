/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {readdir, readFile} from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../../', import.meta.url);

async function readJson(path) {
  return JSON.parse(await readFile(new URL(path, root), 'utf8'));
}

async function workspaceManifests() {
  const repository = await readJson('package.json');
  return Promise.all(repository.workspaces.map(async (directory) => ({
    directory,
    manifest: await readJson(`${directory}/package.json`),
  })));
}

function dependencyNames(manifest) {
  return Object.keys(manifest.dependencies ?? {});
}

test('external-engine adapters depend inward and core/runtime packages never depend back on them', async () => {
  const workspaces = await workspaceManifests();
  const byName = new Map(workspaces.map((entry) => [entry.manifest.name, entry]));
  const adapters = workspaces.filter(({directory}) => directory.startsWith('packages/runtime/external-adapters/'));
  assert.ok(adapters.length > 0);
  const adapterNames = new Set(adapters.map(({manifest}) => manifest.name));

  for (const {manifest} of adapters) {
    for (const dependency of dependencyNames(manifest)) {
      if (!dependency.startsWith('@proof-carrying-workflows/')) continue;
      const target = byName.get(dependency);
      assert.ok(target, `${manifest.name} has an unresolved PCW dependency: ${dependency}`);
      assert.ok(
        target.directory.startsWith('packages/core/') || target.directory.startsWith('packages/runtime/'),
        `${manifest.name} depends outside the inward core/runtime layers: ${dependency}`,
      );
      assert.equal(target.directory.startsWith('packages/runtime/external-adapters/'), false);
    }
  }

  for (const {directory, manifest} of workspaces) {
    if (!directory.startsWith('packages/core/') && !directory.startsWith('packages/runtime/')) continue;
    if (directory.startsWith('packages/runtime/external-adapters/')) continue;
    for (const dependency of dependencyNames(manifest)) {
      assert.equal(adapterNames.has(dependency), false, `${manifest.name} depends outward on ${dependency}`);
    }
  }
});

test('release-version contracts, provider adapters, and Craft mapping preserve dependency direction', async () => {
  const generic = await readJson('packages/core/release-version-resolution/package.json');
  const adapter = await readJson('packages/runtime/release-version-adapters/release-please/package.json');
  const craft = await readJson('packages/profiles/craft-plugin/release-version/package.json');
  assert.deepEqual(Object.keys(generic.dependencies), ['@proof-carrying-workflows/kernel']);
  assert.deepEqual(Object.keys(adapter.exports).sort(), ['.', './contracts', './inspection', './resolution']);
  assert.deepEqual(Object.keys(adapter.dependencies).sort(), [
    '@proof-carrying-workflows/git-adapter',
    '@proof-carrying-workflows/kernel',
    '@proof-carrying-workflows/release-version-resolution',
  ]);
  assert.deepEqual(Object.keys(craft.dependencies).sort(), [
    '@proof-carrying-workflows/kernel',
    '@proof-carrying-workflows/release-version-resolution',
  ]);
  for (const path of ['src/index.mjs', 'src/contracts.mjs', 'src/errors.mjs']) {
    const source = await readFile(new URL(`packages/core/release-version-resolution/${path}`, root), 'utf8');
    assert.equal(/release-please|craft|php/iu.test(source), false, `${path} leaks provider or product semantics`);
    assert.equal(/from ['"]node:(?:fs|child_process|net|http|https)/u.test(source), false, `${path} loads side effects`);
  }
  for (const path of ['src/index.mjs', 'src/contracts.mjs', 'src/constants.mjs', 'src/errors.mjs']) {
    const source = await readFile(new URL(`packages/runtime/release-version-adapters/release-please/${path}`, root), 'utf8');
    assert.equal(/from ['"]node:(?:fs|child_process|net|http|https)/u.test(source), false, `${path} loads inspection capability`);
  }
  for (const path of ['src/index.mjs', 'src/contracts.mjs', 'src/evaluation.mjs']) {
    const source = await readFile(new URL(`packages/profiles/craft-plugin/release-version/${path}`, root), 'utf8');
    assert.equal(source.includes('@proof-carrying-workflows/release-please-version-adapter'), false, `${path} depends on a concrete strategy adapter`);
    assert.equal(/from ['"]node:(?:fs|child_process|net|http|https)/u.test(source), false, `${path} loads side effects`);
  }
});

test('scenario workspaces remain private one-way scenario consumers', async () => {
  const workspaces = await workspaceManifests();
  const scenarios = workspaces.filter(({directory}) => directory.startsWith('tests/'));
  const scenarioNames = new Set(scenarios.map(({manifest}) => manifest.name));
  assert.ok(scenarios.length > 0);

  for (const {directory, manifest} of scenarios) {
    assert.ok(directory.startsWith('tests/scenarios/'), `${directory} is outside the scenario-consumer tier`);
    assert.equal(manifest.private, true, `${directory} must remain private`);
  }

  for (const {directory, manifest} of workspaces) {
    if (directory.startsWith('tests/')) continue;
    for (const dependency of dependencyNames(manifest)) {
      assert.equal(scenarioNames.has(dependency), false, `${manifest.name} depends on scenario package ${dependency}`);
    }
  }
});

test('the standalone CLI composes installation, orchestration and suite tracking', async () => {
  const manifest = await readJson('packages/product/cli/package.json');
  assert.deepEqual(Object.keys(manifest.exports), ['.']);
  assert.deepEqual(manifest.dependencies, {
    '@proof-carrying-workflows/kernel': '0.1.0',
    '@proof-carrying-workflows/orchestrator': '0.1.0',
    '@proof-carrying-workflows/suite-store': '0.1.0',
  });
  assert.equal(Object.hasOwn(manifest, 'bundledDependencies'), false);
  const builder = await readFile(new URL('packages/product/cli/scripts/build.mjs', root), 'utf8');
  assert.match(builder, /'@proof-carrying-workflows\/kernel',[\s\S]*'@proof-carrying-workflows\/orchestrator'/u);
  assert.match(builder, /copyPortableSpecifications/u);
  assert.match(builder, /computeDistributionContentDigest/u);
  const source = await readFile(new URL('packages/product/cli/src/cli.mjs', root), 'utf8');
  assert.match(source, /@proof-carrying-workflows\/orchestrator\/cli-api/u);
  assert.match(source, /runInstallationCli/u);
  assert.doesNotMatch(source, /packages\/runtime|tests\/scenarios\/|external-adapters/u);
});

test('the Docker adapter exposes pure and capability-specific entries explicitly', async () => {
  const manifest = await readJson('packages/runtime/external-adapters/docker-engine/package.json');
  assert.deepEqual(Object.keys(manifest.exports).sort(), [
    '.',
    './acquisition',
    './adapter',
    './contracts',
    './input-inspection',
    './inspection',
    './runner-private-network',
  ]);
});

test('additive external profiles depend inward without weakening external-runtime v2', async () => {
  const profile = await readJson('packages/runtime/external-profiles/runner-private-network/package.json');
  assert.deepEqual(Object.keys(profile.exports).sort(), ['.', './contracts', './signing', './verification']);
  assert.deepEqual(Object.keys(profile.dependencies).sort(), [
    '@proof-carrying-workflows/authenticated-provenance',
    '@proof-carrying-workflows/evidence',
    '@proof-carrying-workflows/external-runtime',
    '@proof-carrying-workflows/kernel',
  ]);
  for (const path of ['src/index.mjs', 'src/contracts.mjs', 'src/verification.mjs']) {
    const source = await readFile(new URL(`packages/runtime/external-profiles/runner-private-network/${path}`, root), 'utf8');
    assert.equal(/from ['"]node:(?:fs|child_process|net|http|https)/u.test(source), false, `${path} loads an execution capability`);
    assert.equal(source.includes('/external-adapters/'), false, `${path} imports a concrete engine adapter`);
    assert.equal(source.includes('./signing.mjs'), false, `${path} imports private-key signing`);
    assert.equal(source.includes('privateKey'), false, `${path} accepts a private key`);
  }
  const v2Contracts = await readFile(new URL('packages/runtime/external-runtime/src/contracts.mjs', root), 'utf8');
  assert.match(v2Contracts, /value\.mode === 'none'/u);
  assert.doesNotMatch(v2Contracts, /runner-private/u);
});

test('the suite store keeps pure and capability-bearing entries explicit', async () => {
  const manifest = await readJson('packages/runtime/suite-store/package.json');
  assert.deepEqual(Object.keys(manifest.exports).sort(), [
    '.',
    './contracts',
    './evaluation',
    './import-v1',
    './inspection',
    './observation',
    './store',
    './tracking',
    './verification',
  ]);
  const pureFiles = ['src/index.mjs', 'src/contracts.mjs', 'src/digests.mjs', 'src/errors.mjs', 'src/evaluation.mjs', 'src/verification.mjs'];
  for (const path of pureFiles) {
    const source = await readFile(new URL(`packages/runtime/suite-store/${path}`, root), 'utf8');
    assert.equal(/from ['"]node:(?:fs|child_process|net|http|https)/u.test(source), false, `${path} loads a side-effect capability`);
    assert.equal(source.includes('@proof-carrying-workflows/git-adapter'), false, `${path} loads Git observation`);
  }
});

test('the generic suite checkpoint anchor owns its contract and isolates signing capability', async () => {
  const manifest = await readJson('packages/runtime/suite-checkpoint-anchor/package.json');
  assert.deepEqual(Object.keys(manifest.exports).sort(), [
    '.',
    './contracts',
    './external-signing',
    './public-contracts-v2',
    './public-external-signing-v2',
    './public-merkle-v2',
    './public-signing-v2',
    './public-verification-v2',
    './signing',
    './verification',
  ]);
  assert.deepEqual(Object.keys(manifest.dependencies).sort(), [
    '@proof-carrying-workflows/authenticated-provenance',
    '@proof-carrying-workflows/kernel',
    '@proof-carrying-workflows/suite-store',
  ]);
  for (const path of [
    'src/index.mjs', 'src/contracts.mjs', 'src/verification.mjs',
    'src/public-contracts-v2.mjs', 'src/public-merkle-v2.mjs', 'src/public-verification-v2.mjs',
  ]) {
    const source = await readFile(new URL(`packages/runtime/suite-checkpoint-anchor/${path}`, root), 'utf8');
    assert.equal(/from ['"]node:(?:fs|child_process|net|http|https)/u.test(source), false, `${path} loads a side-effect capability`);
    assert.equal(source.includes('./signing.mjs'), false, `${path} loads private-key signing`);
    assert.equal(source.includes('./external-signing.mjs'), false, `${path} loads external signing`);
    assert.equal(source.includes('privateKey'), false, `${path} accepts a private key`);
  }
  async function sourceFiles(directory) {
    const entries = await readdir(new URL(`${directory}/`, root), {withFileTypes: true});
    const files = [];
    for (const entry of entries) {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) files.push(...await sourceFiles(path));
      else if (entry.isFile() && entry.name.endsWith('.mjs')) files.push(path);
    }
    return files;
  }
  // The scan includes this file. Build the export strings from declarations.
  const owners = [
    'const SUITE_CHECKPOINT_ANCHOR_ROLE',
    'function canonicalSuiteCheckpointTrustPolicy',
    'function createSuiteCheckpointAnchor',
    'function verifySuiteCheckpointAnchor',
  ].map(declaration => `export ${declaration}`);
  for (const directory of ['packages/profiles', 'tests']) {
    for (const path of await sourceFiles(directory)) {
      const source = await readFile(new URL(path, root), 'utf8');
      for (const owner of owners) assert.equal(source.includes(owner), false, `${path} redefines ${owner}`);
    }
  }
});

test('suite-anchor custody stays provider-neutral and concrete custody adapters depend one way', async () => {
  const workspaces = await workspaceManifests();
  const custody = await readJson('packages/runtime/suite-anchor-custody/package.json');
  const gitAdapter = await readJson('packages/runtime/custody-adapters/git-repository/package.json');
  const githubAdapter = await readJson('packages/runtime/custody-adapters/github-repository/package.json');
  assert.deepEqual(Object.keys(custody.exports).sort(), [
    '.', './contracts', './public-contracts-v2', './public-publication-v2',
    './public-verification-v2', './publication', './verification',
  ]);
  assert.deepEqual(Object.keys(gitAdapter.exports).sort(), ['.', './contracts', './publication']);
  assert.deepEqual(Object.keys(githubAdapter.exports).sort(), ['.', './contracts', './inspection', './publication']);
  for (const adapter of [gitAdapter, githubAdapter]) {
    assert.ok(dependencyNames(adapter).includes('@proof-carrying-workflows/suite-anchor-custody'));
    assert.equal(dependencyNames(custody).includes(adapter.name), false);
  }

  const adapterNames = new Set(workspaces
    .filter(({directory}) => directory.startsWith('packages/runtime/custody-adapters/'))
    .map(({manifest}) => manifest.name));
  for (const {directory, manifest} of workspaces) {
    if (!directory.startsWith('packages/core/') && !directory.startsWith('packages/runtime/')) continue;
    if (directory.startsWith('packages/runtime/custody-adapters/')) continue;
    for (const dependency of dependencyNames(manifest)) {
      assert.equal(adapterNames.has(dependency), false, `${manifest.name} depends outward on ${dependency}`);
    }
  }

  for (const path of [
    'src/index.mjs', 'src/contracts.mjs', 'src/verification.mjs',
    'src/public-contracts-v2.mjs', 'src/public-verification-v2.mjs',
  ]) {
    const source = await readFile(new URL(`packages/runtime/suite-anchor-custody/${path}`, root), 'utf8');
    assert.equal(/from ['"]node:(?:fs|child_process|net|http|https)/u.test(source), false, `${path} loads provider capability`);
    assert.equal(source.includes('/custody-adapters/'), false, `${path} loads a concrete provider`);
    assert.equal(source.includes('./publication.mjs'), false, `${path} loads publication orchestration`);
  }
  for (const directory of [
    'packages/runtime/custody-adapters/git-repository',
    'packages/runtime/custody-adapters/github-repository',
  ]) {
    for (const path of ['src/index.mjs', 'src/contracts.mjs']) {
      const source = await readFile(new URL(`${directory}/${path}`, root), 'utf8');
      assert.equal(/from ['"]node:(?:fs|child_process|net|http|https)/u.test(source), false, `${directory}/${path} loads provider capability`);
      assert.equal(source.includes('./publication.mjs'), false, `${directory}/${path} loads publication`);
      assert.equal(source.includes('./inspection.mjs'), false, `${directory}/${path} loads inspection`);
    }
  }
});

test('signer adapters are explicit one-way capabilities with a pure default contract entry', async () => {
  const workspaces = await workspaceManifests();
  const adapter = await readJson('packages/runtime/signer-adapters/macos-keychain/package.json');
  assert.deepEqual(Object.keys(adapter.exports).sort(), ['.', './contracts', './key-lifecycle', './signing']);
  const signerNames = new Set(workspaces
    .filter(({directory}) => directory.startsWith('packages/runtime/signer-adapters/'))
    .map(({manifest}) => manifest.name));
  for (const {directory, manifest} of workspaces) {
    if (!directory.startsWith('packages/core/') && !directory.startsWith('packages/runtime/')) continue;
    if (directory.startsWith('packages/runtime/signer-adapters/')) continue;
    for (const dependency of dependencyNames(manifest)) {
      assert.equal(signerNames.has(dependency), false, `${manifest.name} depends outward on ${dependency}`);
    }
  }
  for (const path of ['src/index.mjs', 'src/contracts.mjs']) {
    const source = await readFile(new URL(`packages/runtime/signer-adapters/macos-keychain/${path}`, root), 'utf8');
    assert.equal(/from ['"]node:(?:fs|child_process|net|http|https)/u.test(source), false, `${path} loads signer capability`);
    assert.equal(source.includes('./key-lifecycle.mjs'), false, `${path} loads key lifecycle`);
    assert.equal(source.includes('./signing.mjs'), false, `${path} loads signing`);
  }
});

test('the Craft suite-store adapter is an outward profile with an explicit inspection capability', async () => {
  const manifest = await readJson('packages/profiles/craft-plugin/suite-store/package.json');
  assert.deepEqual(Object.keys(manifest.exports).sort(), ['.', './contracts', './inspection']);
  assert.deepEqual(Object.keys(manifest.dependencies).sort(), [
    '@proof-carrying-workflows/craft-plugin-profile',
    '@proof-carrying-workflows/suite-store',
  ]);
  for (const path of ['src/index.mjs', 'src/contracts.mjs', 'src/constants.mjs', 'src/digests.mjs', 'src/errors.mjs']) {
    const source = await readFile(new URL(`packages/profiles/craft-plugin/suite-store/${path}`, root), 'utf8');
    assert.equal(/from ['"]node:(?:fs|child_process|net|http|https)/u.test(source), false, `${path} loads a side-effect capability`);
    assert.equal(source.includes('/inspection'), false, `${path} loads live inspection`);
    assert.equal(source.includes('tests/'), false, `${path} imports scenario tests`);
  }
});

test('the Craft quality-gate adapter owns only technical claim mapping', async () => {
  const manifest = await readJson('packages/profiles/craft-plugin/quality-gate/package.json');
  assert.deepEqual(Object.keys(manifest.exports).sort(), ['.', './contracts']);
  assert.deepEqual(Object.keys(manifest.dependencies).sort(), [
    '@proof-carrying-workflows/craft-plugin-suite-store',
    '@proof-carrying-workflows/kernel',
    '@proof-carrying-workflows/runner-private-network-profile',
    '@proof-carrying-workflows/suite-store',
  ]);
  for (const path of ['src/index.mjs', 'src/contracts.mjs', 'src/errors.mjs']) {
    const source = await readFile(new URL(`packages/profiles/craft-plugin/quality-gate/${path}`, root), 'utf8');
    assert.equal(/from ['"]node:(?:fs|child_process|net|http|https)/u.test(source), false, `${path} loads a side-effect capability`);
    assert.equal(source.includes('tests/'), false, `${path} imports scenario tests`);
    assert.equal(source.includes('/external-adapters/'), false, `${path} imports a concrete engine`);
  }
});
