#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */
import {execFile} from 'node:child_process';
import {cp, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, isAbsolute, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

import {stableStringify} from '@lindemannrock/pcw-kernel';
import {computeProfileDigest, validateProfile} from '@lindemannrock/pcw-orchestrator/contracts';

import {
  computeDistributionContentDigest,
  digestBytes,
  DISTRIBUTION_CONTENT_SERIALIZATION,
  DISTRIBUTION_FORMAT,
  DISTRIBUTION_MANIFEST_PATH,
  DISTRIBUTION_VERSION,
} from '../src/distribution.mjs';

const execFileAsync = promisify(execFile);
const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repositoryRoot = resolve(packageRoot, '../../..');
const dependencies = Object.freeze([
  {name: '@lindemannrock/pcw-kernel', directory: 'packages/core/kernel'},
  {name: '@lindemannrock/pcw-git-adapter', directory: 'packages/runtime/git-adapter'},
  {name: '@lindemannrock/pcw-orchestrator', directory: 'packages/runtime/orchestrator'},
  {name: '@lindemannrock/pcw-suite-store', directory: 'packages/runtime/suite-store'},
]);

// Explicit, reviewable inputs. Never enumerate the surrounding checkout.
const inputs = JSON.parse(await readFile(new URL('./distribution-files.json', import.meta.url)));
async function sourceFile(path) {
  if (await realpath(path) !== path || !(await lstat(path)).isFile()) throw new Error('standalone.input-unsafe');
  return path;
}

async function copyListed(source, destination) {
  const prefix = source.slice(repositoryRoot.length + 1) + '/';
  for (const file of inputs) {
    if (!file.startsWith(prefix)) continue;
    const local = file.slice(prefix.length);
    if (!local.split('/').every(part => /^[a-z0-9][a-z0-9._-]*$/i.test(part))) throw new Error('standalone.input-unsafe');
    const target = join(destination, local);
    await mkdir(dirname(target), {recursive: true});
    await cp(await sourceFile(join(source, local)), target);
  }
}

// Keep the version-2 installation binding without embedding project guides.
async function writeCatalog(staging) {
  const path = 'distribution/catalog.json';
  const bytes = Buffer.from(stableStringify({
    format: 'proof-carrying-workflows.workflow-catalog', version: '1',
    digest: {algorithm: 'sha256', serialization: 'pcw-workflow-bundle-path-length-bytes-v1',
      scope: 'entrypoint-directory-recursive', exclusions: ['package.json', 'test/**']},
    workflows: [],
  }));
  await mkdir(join(staging, 'distribution'), {recursive: true, mode: 0o700});
  await writeFile(join(staging, path), bytes, {mode: 0o600});
  return {bytes, path};
}

async function copyProfiles(staging) {
  const destination = join(staging, 'profiles');
  await mkdir(destination, {recursive: true, mode: 0o700});
  const profile = validateProfile(JSON.parse(await readFile(await sourceFile(join(repositoryRoot, 'packages/runtime/orchestrator/examples/generic-profile.json')), 'utf8')));
  const path = 'profiles/generic-repository.json';
  await writeFile(join(staging, ...path.split('/')), stableStringify(profile), {mode: 0o600});
  return [{digest: computeProfileDigest(profile), id: profile.id, path}];
}

async function copyPackage(source, destination) {
  const manifest = JSON.parse(await readFile(await sourceFile(join(source, 'package.json')), 'utf8'));
  await mkdir(destination, {recursive: true, mode: 0o700});
  // Only the top-level pcw executable is distributed.
  if (source !== packageRoot) delete manifest.bin;
  // Only expose guarded operations, not raw writes or unguarded run imports.
  if (manifest.name === '@lindemannrock/pcw-suite-store') {
    for (const key of ['./store', './observation', './import-v1']) delete manifest.exports[key];
  }
  await writeFile(join(destination, 'package.json'), JSON.stringify(manifest, null, 2) + '\n', {mode: 0o600});
  await copyListed(source, destination);
}

export async function buildStandaloneArchive({outputDirectory, npmExecutable = 'npm', packageVersion = null}) {
  if (typeof outputDirectory !== 'string' || !isAbsolute(outputDirectory)) throw new Error('standalone.output-directory-invalid');
  const output = resolve(outputDirectory);
  await mkdir(output, {recursive: true, mode: 0o700});
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-standalone-build.')));
  const staging = join(root, 'package');
  const cache = join(root, 'npm-cache');
  try {
    await copyPackage(packageRoot, staging);
    await cp(await sourceFile(join(repositoryRoot, 'LICENSE')), join(staging, 'LICENSE'));
    const distributionManifest = JSON.parse(await readFile(join(staging, 'package.json'), 'utf8'));
    if (packageVersion === null) {
      packageVersion = JSON.parse(await readFile(join(repositoryRoot, 'package.json'), 'utf8')).version;
    }
    if (typeof packageVersion !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(packageVersion)) throw new Error('standalone.package-version-invalid');
    distributionManifest.name = '@lindemannrock/pcw';
    distributionManifest.version = packageVersion;
    delete distributionManifest.private;
    distributionManifest.publishConfig = {access: 'public', tag: 'next'};
    const readme = join(staging, 'README.md');
    const instructions = await readFile(readme, 'utf8');
    await writeFile(readme, instructions
      .replace('[MIT License](../../../LICENSE)', '[MIT License](LICENSE)')
      .replaceAll('<version>', packageVersion));
    delete distributionManifest.scripts;
    distributionManifest.files = [...new Set([...(distributionManifest.files ?? []), 'distribution', 'profiles'])].sort();
    distributionManifest.bundledDependencies = [
      '@lindemannrock/pcw-kernel',
      '@lindemannrock/pcw-orchestrator',
      '@lindemannrock/pcw-suite-store',
    ];
    await writeFile(join(staging, 'package.json'), `${JSON.stringify(distributionManifest, null, 2)}\n`, {mode: 0o600});
    for (const dependency of dependencies) {
      const destination = join(staging, 'node_modules', ...dependency.name.split('/'));
      await copyPackage(join(repositoryRoot, dependency.directory), destination);
    }
    const catalog = await writeCatalog(staging);
    const profiles = await copyProfiles(staging);
    const manifest = {
      catalog: {digest: digestBytes(catalog.bytes), path: catalog.path},
      content: {
        algorithm: 'sha256',
        digest: await computeDistributionContentDigest(staging),
        serialization: DISTRIBUTION_CONTENT_SERIALIZATION,
      },
      format: DISTRIBUTION_FORMAT,
      package: {name: distributionManifest.name, version: distributionManifest.version},
      profiles,
      version: DISTRIBUTION_VERSION,
    };
    const manifestBytes = Buffer.from(stableStringify(manifest), 'utf8');
    await writeFile(join(staging, ...DISTRIBUTION_MANIFEST_PATH.split('/')), manifestBytes, {mode: 0o600});
    const result = await execFileAsync(npmExecutable, ['pack', '--json', '--ignore-scripts', '--pack-destination', output], {
      cwd: staging,
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
      timeout: 120_000,
      env: {...process.env, npm_config_cache: cache, npm_config_offline: 'true', npm_config_update_notifier: 'false'},
    });
    const [record] = JSON.parse(result.stdout);
    const bundled = [...record.bundled].sort();
    const expected = dependencies.map(({name}) => name).sort();
    if (bundled.join('\0') !== expected.join('\0')) throw new Error('standalone.bundle-closure-invalid');
    return Object.freeze({
      name: record.name,
      version: record.version,
      filename: record.filename,
      archivePath: join(output, record.filename),
      integrity: record.integrity,
      shasum: record.shasum,
      distributionManifestDigest: digestBytes(manifestBytes),
      contentDigest: manifest.content.digest,
      bundled,
      entryCount: record.entryCount,
    });
  } finally {
    await rm(root, {recursive: true, force: true});
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const index = process.argv.indexOf('--output');
  const outputDirectory = index === -1 ? null : process.argv[index + 1];
  try {
    const result = await buildStandaloneArchive({outputDirectory});
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    const code = typeof error?.message === 'string' && /^standalone\.[a-z-]+$/u.test(error.message) ? error.message : 'standalone.build-failed';
    process.stderr.write(`${code}\n`);
    process.exitCode = 1;
  }
}
