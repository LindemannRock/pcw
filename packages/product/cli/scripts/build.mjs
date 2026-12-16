#!/usr/bin/env node
import {execFile} from 'node:child_process';
import {cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

import {stableStringify} from '@proof-carrying-workflows/kernel';
import {computeProfileDigest, validateProfile} from '@proof-carrying-workflows/orchestrator/contracts';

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
  {name: '@proof-carrying-workflows/kernel', directory: 'packages/core/kernel'},
  {name: '@proof-carrying-workflows/git-adapter', directory: 'packages/runtime/git-adapter'},
  {name: '@proof-carrying-workflows/orchestrator', directory: 'packages/runtime/orchestrator'},
]);

async function copyPortableSpecifications(staging) {
  const source = join(repositoryRoot, 'specifications');
  const destination = join(staging, 'specifications');
  const catalogBytes = await readFile(join(source, 'catalog.json'));
  const catalog = JSON.parse(catalogBytes.toString('utf8'));
  await mkdir(destination, {recursive: true, mode: 0o700});
  await writeFile(join(destination, 'catalog.json'), catalogBytes, {mode: 0o600});
  const directories = [...new Set(catalog.workflows.map(({entrypoint}) => entrypoint.split('/')[1]))].sort();
  for (const directory of directories) {
    const workflowSource = join(source, directory);
    await cp(workflowSource, join(destination, directory), {
      recursive: true,
      preserveTimestamps: true,
      filter(path) {
        const local = relative(workflowSource, path);
        if (local === '') return true;
        const parts = local.split(sep);
        return !parts.includes('test') && parts.at(-1) !== 'package.json';
      },
    });
  }
  return {bytes: catalogBytes, path: 'specifications/catalog.json'};
}

async function copyProfiles(staging) {
  const destination = join(staging, 'profiles');
  await mkdir(destination, {recursive: true, mode: 0o700});
  const profile = validateProfile(JSON.parse(await readFile(join(repositoryRoot, 'packages/runtime/orchestrator/examples/generic-profile.json'), 'utf8')));
  const path = 'profiles/generic-repository.json';
  await writeFile(join(staging, ...path.split('/')), stableStringify(profile), {mode: 0o600});
  return [{digest: computeProfileDigest(profile), id: profile.id, path}];
}

async function copyPackage(source, destination, includeDevelopment = false) {
  const manifest = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
  await mkdir(destination, {recursive: true, mode: 0o700});
  await writeFile(join(destination, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`, {mode: 0o600});
  for (const entry of manifest.files ?? []) await cp(join(source, entry), join(destination, entry), {recursive: true, preserveTimestamps: true});
  for (const entry of ['README.md', 'LICENSE', 'LICENCE']) {
    await cp(join(source, entry), join(destination, entry), {preserveTimestamps: true}).catch((error) => {
      if (error?.code !== 'ENOENT') throw error;
    });
  }
  if (includeDevelopment) await cp(join(source, 'src'), join(destination, 'src'), {recursive: true, preserveTimestamps: true});
}

export async function buildStandaloneArchive({outputDirectory, npmExecutable = 'npm', packageVersion = null}) {
  if (typeof outputDirectory !== 'string' || !isAbsolute(outputDirectory)) throw new Error('standalone.output-directory-invalid');
  const output = resolve(outputDirectory);
  await mkdir(output, {recursive: true, mode: 0o700});
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-standalone-build.')));
  const staging = join(root, 'package');
  const cache = join(root, 'npm-cache');
  try {
    await copyPackage(packageRoot, staging, true);
    const distributionManifest = JSON.parse(await readFile(join(staging, 'package.json'), 'utf8'));
    if (packageVersion === null) {
      packageVersion = JSON.parse(await readFile(join(repositoryRoot, 'package.json'), 'utf8')).version;
    }
    if (typeof packageVersion !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(packageVersion)) throw new Error('standalone.package-version-invalid');
    distributionManifest.version = packageVersion;
    const readme = join(staging, 'README.md');
    const instructions = await readFile(readme, 'utf8');
    await writeFile(readme, instructions.replace('proof-carrying-workflows-cli-<version>.tgz', `proof-carrying-workflows-cli-${packageVersion}.tgz`));
    delete distributionManifest.scripts;
    distributionManifest.files = [...new Set([...(distributionManifest.files ?? []), 'distribution', 'profiles', 'specifications'])].sort();
    distributionManifest.bundledDependencies = [
      '@proof-carrying-workflows/kernel',
      '@proof-carrying-workflows/orchestrator',
    ];
    await writeFile(join(staging, 'package.json'), `${JSON.stringify(distributionManifest, null, 2)}\n`, {mode: 0o600});
    for (const dependency of dependencies) {
      const destination = join(staging, 'node_modules', ...dependency.name.split('/'));
      await copyPackage(join(repositoryRoot, dependency.directory), destination);
    }
    const catalog = await copyPortableSpecifications(staging);
    const profiles = await copyProfiles(staging);
    await mkdir(join(staging, 'distribution'), {recursive: true, mode: 0o700});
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
