/** @copyright Copyright (c) 2026 LindemannRock */
import {execFile} from 'node:child_process';
import {mkdtemp, realpath, rm} from 'node:fs/promises';
import {isAbsolute, join, resolve} from 'node:path';
import {promisify} from 'node:util';

import {canonicalize} from '@proof-carrying-workflows/kernel';
import {publishSuiteAnchorToGit} from '@proof-carrying-workflows/git-repository-custody-adapter/publication';
import {
  createSuiteAnchorPublication,
  publishSuiteAnchorPublication,
} from '@proof-carrying-workflows/suite-anchor-custody/publication';
import {computeSuiteAnchorPublicationDigest} from '@proof-carrying-workflows/suite-anchor-custody/contracts';
import {createStoreManifest} from '@proof-carrying-workflows/suite-store/contracts';
import {buildSuiteCheckpoint} from '@proof-carrying-workflows/suite-store/evaluation';

import {asScenarioError, SuiteAnchorCustodyScenarioError} from './errors.mjs';
import {verifyLocalCustodyPreflightOffline} from './offline.mjs';
import {publishWithOneExactRecovery} from './recovery.mjs';

const execFileAsync = promisify(execFile);

function exactRecord(value, fields) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new SuiteAnchorCustodyScenarioError('scenario.input-invalid');
  }
  const actual = Object.keys(value).sort();
  const expected = [...fields].sort();
  if (actual.length !== expected.length || actual.some((field, index) => field !== expected[index])) {
    throw new SuiteAnchorCustodyScenarioError('scenario.input-invalid');
  }
}

function environment() {
  return {
    LANG: 'C',
    LC_ALL: 'C',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
  };
}

async function initialize(gitExecutable, argumentsList) {
  await execFileAsync(gitExecutable, [
    '-c', 'core.hooksPath=/dev/null',
    '-c', 'protocol.file.allow=always',
    ...argumentsList,
  ], {
    encoding: 'buffer',
    env: environment(),
    maxBuffer: 1024 * 1024,
    timeout: 10_000,
  });
}

function checkpoint(eventCount) {
  return buildSuiteCheckpoint({
    manifest: createStoreManifest('local-custody-preflight'),
    eventCount,
    ledgerHeadDigest: eventCount === 0 ? null : `sha256:${'a'.repeat(64)}`,
    targetHeads: new Map(),
    claimHeads: new Map(),
    runHeads: new Map(),
  });
}

export async function runLocalSuiteAnchorCustodyPreflight(request) {
  let root;
  let cleanupFailed = false;
  try {
    exactRecord(request, ['gitExecutable', 'temporaryParent', 'signing']);
    exactRecord(request.signing, [
      'trustPolicy',
      'expectedTrustPolicyDigest',
      'expectedSignerKeyId',
      'signer',
    ]);
    if (!isAbsolute(request.gitExecutable) || resolve(request.gitExecutable) !== request.gitExecutable ||
      !isAbsolute(request.temporaryParent) || resolve(request.temporaryParent) !== request.temporaryParent ||
      typeof request.signing.signer !== 'function') {
      throw new SuiteAnchorCustodyScenarioError('scenario.input-invalid');
    }
    const gitExecutable = await realpath(request.gitExecutable);
    const temporaryParent = await realpath(request.temporaryParent);
    if (gitExecutable !== request.gitExecutable || temporaryParent !== request.temporaryParent) {
      throw new SuiteAnchorCustodyScenarioError('scenario.input-invalid');
    }
    root = await realpath(await mkdtemp(join(temporaryParent, 'pcw-suite-anchor-custody.')));
    const repositoryPath = join(root, 'publication');
    const remotePath = join(root, 'provider.git');
    await initialize(gitExecutable, ['init', '--quiet', '--initial-branch=pcw-suite-anchor', repositoryPath]);
    await initialize(gitExecutable, ['init', '--quiet', '--bare', remotePath]);

    const firstCheckpoint = checkpoint(0);
    const first = await createSuiteAnchorPublication({
      version: '1',
      sequence: 1,
      expectedPreviousPublicationDigest: null,
      storeId: 'local-custody-preflight',
      checkpoint: firstCheckpoint.checkpoint,
      expectedCheckpointDigest: firstCheckpoint.digest,
      trustPolicy: request.signing.trustPolicy,
      expectedTrustPolicyDigest: request.signing.expectedTrustPolicyDigest,
      expectedSignerKeyId: request.signing.expectedSignerKeyId,
      signer: request.signing.signer,
    });
    const firstDigest = computeSuiteAnchorPublicationDigest(first);
    const firstPublished = await publishSuiteAnchorPublication({
      version: '1',
      publication: first,
      expectedPublicationDigest: firstDigest,
      expectedProviderHead: null,
      expectedCheckpointDigest: firstCheckpoint.digest,
      trustPolicy: request.signing.trustPolicy,
      expectedTrustPolicyDigest: request.signing.expectedTrustPolicyDigest,
      expectedSequence: 1,
      expectedPreviousPublicationDigest: null,
      policyContext: 'external-selection',
      publisher: ({publication, publicationDigest, expectedProviderHead}) => publishWithOneExactRecovery({
        version: '1',
        gitExecutable,
        repositoryPath,
        remotePath,
        publication,
        expectedPublicationDigest: publicationDigest,
        expectedProviderHead,
        expectedCheckpointDigest: firstCheckpoint.digest,
        trustPolicy: request.signing.trustPolicy,
        expectedTrustPolicyDigest: request.signing.expectedTrustPolicyDigest,
        expectedSequence: 1,
        expectedPreviousPublicationDigest: null,
        policyContext: 'external-selection',
      }, publishSuiteAnchorToGit),
    });
    if (firstPublished.providerReceipt.outcome !== 'published') {
      throw new SuiteAnchorCustodyScenarioError('scenario.publication-incomplete');
    }

    const secondCheckpoint = checkpoint(1);
    const second = await createSuiteAnchorPublication({
      version: '1',
      sequence: 2,
      expectedPreviousPublicationDigest: firstDigest,
      storeId: 'local-custody-preflight',
      checkpoint: secondCheckpoint.checkpoint,
      expectedCheckpointDigest: secondCheckpoint.digest,
      trustPolicy: request.signing.trustPolicy,
      expectedTrustPolicyDigest: request.signing.expectedTrustPolicyDigest,
      expectedSignerKeyId: request.signing.expectedSignerKeyId,
      signer: request.signing.signer,
    });
    const secondDigest = computeSuiteAnchorPublicationDigest(second);
    const secondPublished = await publishSuiteAnchorPublication({
      version: '1',
      publication: second,
      expectedPublicationDigest: secondDigest,
      expectedProviderHead: firstPublished.providerReceipt.publishedProviderHead,
      expectedCheckpointDigest: secondCheckpoint.digest,
      trustPolicy: request.signing.trustPolicy,
      expectedTrustPolicyDigest: request.signing.expectedTrustPolicyDigest,
      expectedSequence: 2,
      expectedPreviousPublicationDigest: firstDigest,
      policyContext: 'external-selection',
      publisher: ({publication, publicationDigest, expectedProviderHead}) => publishWithOneExactRecovery({
        version: '1',
        gitExecutable,
        repositoryPath,
        remotePath,
        publication,
        expectedPublicationDigest: publicationDigest,
        expectedProviderHead,
        expectedCheckpointDigest: secondCheckpoint.digest,
        trustPolicy: request.signing.trustPolicy,
        expectedTrustPolicyDigest: request.signing.expectedTrustPolicyDigest,
        expectedSequence: 2,
        expectedPreviousPublicationDigest: firstDigest,
        policyContext: 'external-selection',
      }, publishSuiteAnchorToGit),
    });
    if (secondPublished.providerReceipt.outcome !== 'published') {
      throw new SuiteAnchorCustodyScenarioError('scenario.publication-incomplete');
    }

    const publications = [first, second];
    const policySelections = publications.map((publication) => ({
      publicationDigest: computeSuiteAnchorPublicationDigest(publication),
      trustPolicy: request.signing.trustPolicy,
      expectedTrustPolicyDigest: request.signing.expectedTrustPolicyDigest,
      policyContext: 'external-selection',
    }));
    await rm(root, {recursive: true});
    root = undefined;
    const offline = verifyLocalCustodyPreflightOffline({
      publications,
      policySelections,
      expectedHeadPublicationDigest: secondDigest,
    });
    return canonicalize({
      ...offline,
      providerCheckoutDeletedBeforeVerification: true,
      publicationDigests: [firstDigest, secondDigest],
    });
  } catch (error) {
    throw asScenarioError(error);
  } finally {
    if (root !== undefined) {
      try {
        await rm(root, {recursive: true});
      } catch {
        cleanupFailed = true;
      }
    }
    if (cleanupFailed) throw new SuiteAnchorCustodyScenarioError('scenario.cleanup-failed');
  }
}
