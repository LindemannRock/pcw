/** @copyright Copyright (c) 2026 LindemannRock */
import {generateKeyPairSync} from 'node:crypto';
import {execFile} from 'node:child_process';
import {chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

import {
  computeTrustPolicyDigest,
  keyIdFromPublicKey,
  publicKeyRecordFromKey,
} from '@proof-carrying-workflows/authenticated-provenance';
import {
  buildDomainAuthorityPayload,
  computeCraftPluginProfileDigest,
  getCraftPluginProfile,
} from '@proof-carrying-workflows/craft-plugin-profile';
import {inspectCraftPluginTarget} from '@proof-carrying-workflows/craft-plugin-profile/inspection';

import {
  computeCraftExecutionAuthorityDigest,
  materializeCraftEvidenceProposal,
} from '../src/index.mjs';
import {inspectCraftEvidenceResolution} from '../src/inspection.mjs';

const execFileAsync = promisify(execFile);

async function git(cwd, args) {
  await execFileAsync('git', args, {
    cwd,
    env: {
      GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
      GIT_AUTHOR_NAME: 'PCW Fixture',
      GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
      GIT_COMMITTER_NAME: 'PCW Fixture',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_OPTIONAL_LOCKS: '0',
      GIT_TERMINAL_PROMPT: '0',
      LANG: 'C',
      LC_ALL: 'C',
      PATH: process.env.PATH,
      TZ: 'UTC',
    },
  });
}

async function adoptionConfig() {
  const profileEntry = fileURLToPath(import.meta.resolve('@proof-carrying-workflows/craft-plugin-profile'));
  return JSON.parse(await readFile(join(dirname(profileEntry), '../examples/adoption.json'), 'utf8'));
}

function trustMaterial() {
  const {publicKey} = generateKeyPairSync('ed25519');
  const keyId = keyIdFromPublicKey(publicKey);
  const trustPolicy = {
    version: '1',
    format: 'proof-carrying-workflows.evidence-runner-trust-policy',
    id: 'craft-evidence-package-test-policy',
    generation: 1,
    keys: [{keyId, algorithm: 'ed25519', publicKey: publicKeyRecordFromKey(publicKey), roles: ['evidence-runner'], status: 'active'}],
  };
  return {trustPolicy, trustPolicyDigest: computeTrustPolicyDigest(trustPolicy)};
}

export async function createContractFixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pcw-craft-evidence-contract.')));
  try {
    const workspaceRoot = join(root, 'workspace');
    const repositoryPath = join(workspaceRoot, 'example-plugin');
    await mkdir(join(repositoryPath, 'src/translations/en'), {recursive: true});
    await mkdir(join(repositoryPath, 'docs'), {recursive: true});
    await mkdir(join(repositoryPath, 'scripts'), {recursive: true});
    await mkdir(join(repositoryPath, '.internal/audit'), {recursive: true});
    await mkdir(join(repositoryPath, '.internal/docs'), {recursive: true});
    await writeFile(join(repositoryPath, 'composer.json'), `${JSON.stringify({
      name: 'example-vendor/craft-example',
      type: 'craft-plugin',
      require: {'example-vendor/craft-plugin-base': '^1.0'},
      scripts: {ci: 'phpstan', 'ci:full': ['@ci', '@test'], 'quality-gate': 'node scripts/quality-gate.mjs', 'fix-cs': 'ecs check --fix'},
      extra: {handle: 'example-plugin'},
    })}\n`);
    await writeFile(join(repositoryPath, 'README.md'), '# Example\n\n## ⚠️ Pre-Release\n');
    await writeFile(join(repositoryPath, '.gitignore'), '/.internal/\n');
    await writeFile(join(repositoryPath, 'src/Plugin.php'), '<?php\n');
    await writeFile(join(repositoryPath, 'src/translations/en/example.php'), '<?php return [];\n');
    await writeFile(join(repositoryPath, 'docs/index.md'), '# Docs\n');
    const actPath = join(repositoryPath, 'scripts/act-quality-gates');
    await writeFile(actPath, `#!${process.execPath}\nprocess.exit(0);\n`);
    await chmod(actPath, 0o755);
    await writeFile(join(repositoryPath, 'scripts/quality-gate.mjs'), 'process.exit(0);\n');
    await writeFile(join(repositoryPath, 'phpstan.neon'), 'parameters: {}\n');
    await writeFile(join(repositoryPath, 'ecs.php'), '<?php return null;\n');
    await writeFile(join(repositoryPath, 'phpunit.xml.dist'), '<phpunit/>\n');
    for (const [path, contents] of [
      ['.internal/audit/pre-release.md', 'pre-release audit\n'],
      ['.internal/audit/post-release.md', 'post-release audit\n'],
      ['.internal/docs/audit.md', 'Docs-current: NO\n'],
      ['.internal/docs/source-inventory.md', '# Inventory\n'],
      ['.internal/translations.md', 'Translation-final: NO\n'],
      ['.internal/release-checklist.md', 'Release-ready: NO\n'],
      ['.internal/todo.md', '# Todo\n'],
      ['.internal/plan.md', '# Plan\n'],
    ]) await writeFile(join(repositoryPath, path), contents);
    await git(repositoryPath, ['init', '--initial-branch', 'main']);
    await git(repositoryPath, ['add', '--', '.']);
    await git(repositoryPath, ['commit', '--no-gpg-sign', '-m', 'fixture']);

    const config = await adoptionConfig();
    const profile = getCraftPluginProfile();
    const report = await inspectCraftPluginTarget({workspaceRoot, pluginTarget: 'example-plugin', adoptionConfig: config});
    const recipeIds = ['composer-ci', 'composer-ci-full', 'composer-quality-gate'];
    const domainAuthority = buildDomainAuthorityPayload({
      profile,
      adoptionConfig: config,
      report,
      workflowId: 'audit',
      phase: 'pre-release',
      mode: 'complete',
      completionIntent: 'package-change-set',
      meaningfulTests: 'required',
      requiredCheckRecipeIds: recipeIds,
      externalCoordinationDecisions: [],
    });
    const resolution = await inspectCraftEvidenceResolution({
      targetPath: repositoryPath,
      profile,
      adoptionConfig: config,
      adoptionReport: report,
      domainAuthority,
      selections: recipeIds.map((recipeId) => ({
        recipeId,
        executablePath: process.execPath,
        workingDirectory: '.',
        environment: {LANG: 'C'},
        timeoutMilliseconds: 5_000,
        maxOutputBytes: 64 * 1024,
        containerPaths: {target: '/workspace/example-plugin', workspace: '/workspace'},
      })),
    });
    const trust = trustMaterial();
    const authorization = {
      version: '1',
      id: 'craft-evidence-package-test-authorization',
      baselineSnapshot: report.repository.initialSnapshot,
      allowedPathSelectors: [{kind: 'path', value: 'src/Plugin.php'}],
      deniedPathSelectors: [],
      allowedActions: ['modify'],
      requiredEvidence: recipeIds,
    };
    const claims = {version: '1', claims: [{id: 'craft-evidence-package-test-claim', state: 'current', snapshot: report.repository.initialSnapshot, pathDependencySelectors: [{kind: 'path', value: 'README.md'}]}]};
    const orchestration = {
      authorityId: 'craft-evidence-package-test',
      profileId: profile.id,
      profileDigest: computeCraftPluginProfileDigest(profile),
      workflowId: 'audit',
      baselineSnapshot: report.repository.initialSnapshot,
    };
    const {proposal, plan} = materializeCraftEvidenceProposal({
      resolution,
      profile,
      adoptionConfig: config,
      adoptionReport: report,
      domainAuthority,
      orchestration,
      authorization,
      claims,
      planId: 'craft-evidence-package-test-plan',
      runnerTrustPolicy: {id: trust.trustPolicy.id, generation: trust.trustPolicy.generation, digest: trust.trustPolicyDigest},
    });
    const executionAuthority = {...proposal, format: 'proof-carrying-workflows.craft-plugin-execution-authority'};
    const anchors = {
      expectedExecutionAuthorityDigest: computeCraftExecutionAuthorityDigest(executionAuthority),
      expectedLinkedAuthorityDigest: proposal.linkedAuthorityDigest,
      expectedTrustPolicyDigest: trust.trustPolicyDigest,
    };
    return {
      root,
      profile,
      config,
      report,
      domainAuthority,
      resolution,
      proposal,
      plan,
      trustPolicy: trust.trustPolicy,
      anchors,
      async cleanup() { await rm(root, {recursive: true, force: true}); },
    };
  } catch (error) {
    await rm(root, {recursive: true, force: true});
    throw error;
  }
}
