/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const execFileAsync = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const PACKAGES = Object.freeze([
  {
    directory: 'packages/core/kernel',
    name: '@proof-carrying-workflows/kernel',
    exports: ['ContractValidationError', 'canonicalize', 'evaluate', 'stableStringify'],
    bins: ['pcw-evaluate'],
  },
  {
    directory: 'packages/core/release-version-resolution',
    name: '@proof-carrying-workflows/release-version-resolution',
    exports: [
      'ReleaseVersionContractError',
      'createReleaseVersionResolution',
      'createReleaseVersionStrategyDiscovery',
      'digestReleaseVersionRecord',
      'evaluateReleaseVersionCurrentness',
      'validateReleaseVersionCandidate',
      'validateReleaseVersionResolution',
      'validateReleaseVersionStrategySelection',
    ],
  },
  {
    directory: 'packages/runtime/git-adapter',
    name: '@proof-carrying-workflows/git-adapter',
    exports: ['GitAdapterError', 'captureGitTransition', 'captureGitWorktreeTransition'],
    bins: ['pcw-git-capture', 'pcw-git-worktree-capture'],
  },
  {
    directory: 'packages/runtime/release-version-adapters/release-please',
    name: '@proof-carrying-workflows/release-please-version-adapter',
    exports: [
      'RELEASE_PLEASE_ADAPTER_ID',
      'RELEASE_PLEASE_ADAPTER_VERSION',
      'ReleasePleaseAdapterError',
      'validateReleasePleaseInput',
      'validateReleasePleaseSelection',
      'validateReleasePleaseToolResult',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/release-please-version-adapter/contracts',
      exports: ['validateReleasePleaseInput', 'validateReleasePleaseSelection', 'validateReleasePleaseToolResult'],
    }, {
      name: '@proof-carrying-workflows/release-please-version-adapter/inspection',
      exports: ['inspectReleasePleaseCandidate'],
    }, {
      name: '@proof-carrying-workflows/release-please-version-adapter/resolution',
      exports: ['resolveReleasePleaseVersion'],
    }],
  },
  {
    directory: 'packages/runtime/composition',
    name: '@proof-carrying-workflows/composition',
    exports: [
      'CompositionError',
      'composeGitEvaluation',
      'verifyEvaluationArtifact',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/composition/verification',
      exports: ['verifyEvaluationArtifact'],
    }],
    bins: ['pcw-compose', 'pcw-verify-evaluation'],
  },
  {
    directory: 'packages/runtime/evidence',
    name: '@proof-carrying-workflows/evidence',
    exports: [
      'EvidenceRunnerError',
      'evidenceRecordsFromArtifact',
      'runGitEvidence',
      'verifyEvidenceRunArtifact',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/evidence/contracts',
      exports: ['digestEvidencePlan', 'validateEvidencePlan'],
    }, {
      name: '@proof-carrying-workflows/evidence/inspection',
      exports: ['inspectExecutable'],
    }, {
      name: '@proof-carrying-workflows/evidence/verification',
      exports: ['evidenceRecordsFromArtifact', 'verifyEvidenceRunArtifact'],
    }],
    bins: ['pcw-run-evidence', 'pcw-verify-evidence'],
  },
  {
    directory: 'packages/runtime/linked-proof',
    name: '@proof-carrying-workflows/linked-proof',
    exports: [
      'LinkedProofError',
      'computeLinkedAuthorityDigest',
      'createLinkedProofBundle',
      'evidenceRecordSetDigest',
      'verifyLinkedProofBundle',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/linked-proof/verification',
      exports: ['verifyLinkedProofBundle'],
    }],
    bins: ['pcw-build-linked-proof', 'pcw-verify-linked-proof'],
  },
  {
    directory: 'packages/runtime/authenticated-provenance',
    name: '@proof-carrying-workflows/authenticated-provenance',
    exports: [
      'AuthenticatedProvenanceError',
      'computeTrustPolicyDigest',
      'createEvidenceAttestation',
      'verifyEvidenceAttestation',
      'verifyLinkedProofWithEvidenceAttestation',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/authenticated-provenance/keys',
      exports: ['keyIdFromPublicKey', 'publicKeyFromRecord', 'publicKeyRecordFromKey'],
    }, {
      name: '@proof-carrying-workflows/authenticated-provenance/runtime-v2',
      exports: [
        'EXTERNAL_RUNTIME_POLICY_FORMAT',
        'EXTERNAL_RUNTIME_ROLE',
        'EXTERNAL_RUNTIME_SUBJECT_FORMAT',
        'canonicalExternalRuntimeSubject',
        'canonicalExternalRuntimeTrustPolicy',
        'computeExternalRuntimeTrustPolicyDigest',
        'createExternalRuntimeAttestation',
        'validateExternalRuntimeSigningAuthority',
        'verifyExternalRuntimeAttestation',
      ],
    }],
    bins: ['pcw-verify-authenticated-provenance'],
  },
  {
    directory: 'packages/runtime/external-runtime',
    name: '@proof-carrying-workflows/external-runtime',
    exports: [
      'ExternalRuntimeError',
      'buildExternalRuntimeEnvelope',
      'buildExternalRuntimeObservation',
      'buildExternalRuntimeObservationFromEvidence',
      'computeExternalRuntimeAuthorityDigest',
      'computeExternalRuntimePlanDigest',
      'createSentinel',
      'deriveExternalRuntimeAuthority',
      'externalRuntimeSubject',
      'validateExternalRuntimeAuthority',
      'validateExternalRuntimeObservation',
      'validateExternalRuntimePlan',
      'validatePlanAgainstAuthority',
      'zeroResidueDigest',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/external-runtime/contracts',
      exports: ['computeExternalRuntimeAuthorityDigest', 'computeExternalRuntimePlanDigest', 'validateExternalRuntimeAuthority', 'validateExternalRuntimePlan'],
    }, {
      name: '@proof-carrying-workflows/external-runtime/verification',
      exports: ['verifyExternalRuntimeEvidenceEnvelope'],
    }, {
      name: '@proof-carrying-workflows/external-runtime/supervisor',
      exports: ['recoverExternalRuntimeRuns', 'runExternalRuntime'],
    }],
  },
  {
    directory: 'packages/runtime/external-profiles/runner-private-network',
    name: '@proof-carrying-workflows/runner-private-network-profile',
    exports: [
      'RUNNER_PRIVATE_NETWORK_ROLE',
      'RunnerPrivateNetworkError',
      'buildRunnerPrivateNetworkEnvelope',
      'buildRunnerPrivateNetworkObservation',
      'computeRunnerPrivateNetworkAuthorityDigest',
      'computeRunnerPrivateNetworkPlanDigest',
      'deriveRunnerPrivateNetworkAuthority',
      'validateRunnerPrivateNetworkPlan',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/runner-private-network-profile/contracts',
      exports: ['computeRunnerPrivateNetworkAuthorityDigest', 'computeRunnerPrivateNetworkPlanDigest', 'validateRunnerPrivateNetworkPlan'],
    }, {
      name: '@proof-carrying-workflows/runner-private-network-profile/signing',
      exports: ['createRunnerPrivateNetworkAttestation'],
    }, {
      name: '@proof-carrying-workflows/runner-private-network-profile/verification',
      exports: ['verifyRunnerPrivateNetworkEnvelope'],
    }],
  },
  {
    directory: 'packages/runtime/external-adapters/docker-engine',
    name: '@proof-carrying-workflows/docker-engine-adapter',
    exports: [
      'DockerEngineAdapterError',
      'buildDockerContainerCreateArguments',
      'buildDockerStartArguments',
      'dockerOwnership',
      'dockerProcessEnvironment',
      'validateDockerAdapterConfiguration',
      'validateDockerRuntimeFacts',
      'validateGuestToolManifest',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/docker-engine-adapter/contracts',
      exports: ['buildDockerContainerCreateArguments', 'validateDockerAdapterConfiguration'],
    }, {
      name: '@proof-carrying-workflows/docker-engine-adapter/acquisition',
      exports: ['acquireDockerLauncher', 'verifyCachedDockerLauncher'],
    }, {
      name: '@proof-carrying-workflows/docker-engine-adapter/input-inspection',
      exports: ['computeReadOnlyInputTreeDigest', 'verifyReadOnlyInputTrees'],
    }, {
      name: '@proof-carrying-workflows/docker-engine-adapter/inspection',
      exports: ['inspectDockerRuntime', 'validateDockerContainerInspection'],
    }, {
      name: '@proof-carrying-workflows/docker-engine-adapter/adapter',
      exports: ['DockerEngineAdapter', 'prepareDockerRuntime', 'verifyCandidateExecutable'],
    }, {
      name: '@proof-carrying-workflows/docker-engine-adapter/runner-private-network',
      exports: [
        'buildRunnerPrivateNetworkApplicationCreateArguments',
        'buildRunnerPrivateNetworkDatabaseCreateArguments',
        'runDockerRunnerPrivateNetwork',
        'runnerPrivateNetworkDockerNames',
      ],
    }],
  },
  {
    directory: 'packages/runtime/orchestrator',
    name: '@proof-carrying-workflows/orchestrator',
    exports: [
      'OrchestratorError',
      'beginRun',
      'computeAuthorityDigest',
      'computeProfileDigest',
      'inspectRun',
      'inspectRunAuthorityReference',
      'inspectRunResultReference',
      'interruptRun',
      'startRun',
      'submitRun',
      'validateAuthority',
      'validateProfile',
      'validateRun',
      'verifyRunHistory',
      'verifyStoredRun',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/orchestrator/contracts',
      exports: ['computeAuthorityDigest', 'computeProfileDigest', 'validateAuthority', 'validateProfile'],
    }, {
      name: '@proof-carrying-workflows/orchestrator/cli-api',
      exports: ['inspectProfile', 'runPcwCli'],
    }, {
      name: '@proof-carrying-workflows/orchestrator/inspection',
      exports: ['inspectRun', 'inspectRunHandoff', 'inspectRunAuthorityReference', 'inspectRunResultReference', 'verifyStoredRun'],
    }, {
      name: '@proof-carrying-workflows/orchestrator/verification',
      exports: ['verifyRunHistory'],
    }],
    bins: ['pcw'],
  },
  {
    directory: 'packages/product/adoption-readiness',
    name: '@proof-carrying-workflows/adoption-readiness',
    exports: [
      'ADOPTION_ITEM_STATUSES',
      'ADOPTION_READINESS_FORMAT',
      'ADOPTION_READINESS_VERSION',
      'ADOPTION_REQUIREMENT_CLASSES',
      'AdoptionReadinessError',
      'evaluateAdoptionReadiness',
      'recoverAdoptionReadiness',
      'serializeAdoptionReadiness',
      'validateAdoptionReadinessRecord',
      'validateAdoptionReadinessTransition',
    ],
  },
  {
    directory: 'packages/product/cli',
    name: '@proof-carrying-workflows/cli',
    exports: [
      'INSTALLATION_FORMAT',
      'INSTALLATION_VERSION',
      'InstallationError',
      'PCW_STANDALONE_DISTRIBUTION',
      'initializeInstallation',
      'updateInstallation',
      'validateInstallation',
      'validateInstallationRecord',
    ],
    bins: ['pcw'],
  },
  {
    directory: 'packages/runtime/suite-store',
    name: '@proof-carrying-workflows/suite-store',
    exports: [
      'SuiteStoreError',
      'buildSuiteCheckpoint',
      'computeCheckpointDigest',
      'evaluateExpectationSet',
      'validateClaim',
      'validateExpectationSet',
      'validateTransition',
      'verifyExpectedCheckpoint',
      'verifySuiteLedger',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/suite-store/contracts',
      exports: ['validateClaim', 'validateExpectationSet', 'validateTransition', 'verifyExpectedCheckpoint'],
    }, {
      name: '@proof-carrying-workflows/suite-store/evaluation',
      exports: ['buildSuiteCheckpoint', 'evaluateExpectationSet'],
    }, {
      name: '@proof-carrying-workflows/suite-store/verification',
      exports: ['verifySuiteLedger'],
    }, {
      name: '@proof-carrying-workflows/suite-store/inspection',
      exports: ['createStoredSuiteCheckpoint', 'evaluateStoredExpectationSet', 'inspectSuiteStore', 'readApprovedRequirements', 'readExpectationSet'],
    }, {
      name: '@proof-carrying-workflows/suite-store/tracking',
      exports: ['inspectCheckout', 'readReviewScope', 'reviewSuite', 'trackSuite'],
    }, {
      name: '@proof-carrying-workflows/suite-store/store',
      exports: ['initializeSuiteStore', 'registerSuiteClaim', 'registerSuiteTransition'],
    }, {
      name: '@proof-carrying-workflows/suite-store/observation',
      exports: ['observeCommittedTransition', 'registerCommittedTransition'],
    }, {
      name: '@proof-carrying-workflows/suite-store/import-v1',
      exports: ['importOrchestratorV1Run'],
    }],
  },
  {
    directory: 'packages/runtime/suite-checkpoint-anchor',
    name: '@proof-carrying-workflows/suite-checkpoint-anchor',
    exports: [
      'SUITE_CHECKPOINT_ANCHOR_ROLE',
      'SUITE_CHECKPOINT_ANCHOR_SUBJECT_FORMAT',
      'SUITE_CHECKPOINT_TRUST_POLICY_FORMAT',
      'SuiteCheckpointAnchorError',
      'buildSuiteCheckpointAnchorSubject',
      'canonicalSuiteCheckpointAnchorRecord',
      'canonicalSuiteCheckpointAnchorSubject',
      'canonicalSuiteCheckpointTrustPolicy',
      'computeSuiteCheckpointTrustPolicyDigest',
      'validateAnchoredSuiteCheckpointTrustPolicy',
      'verifySuiteCheckpointAnchor',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/suite-checkpoint-anchor/contracts',
      exports: [
        'buildSuiteCheckpointAnchorSubject',
        'canonicalSuiteCheckpointAnchorSubject',
        'canonicalSuiteCheckpointTrustPolicy',
        'computeSuiteCheckpointTrustPolicyDigest',
      ],
    }, {
      name: '@proof-carrying-workflows/suite-checkpoint-anchor/verification',
      exports: ['canonicalSuiteCheckpointAnchorRecord', 'verifySuiteCheckpointAnchor'],
    }, {
      name: '@proof-carrying-workflows/suite-checkpoint-anchor/signing',
      exports: ['createSuiteCheckpointAnchor'],
    }, {
      name: '@proof-carrying-workflows/suite-checkpoint-anchor/external-signing',
      exports: ['createSuiteCheckpointAnchorWithSigner'],
    }],
  },
  {
    directory: 'packages/runtime/suite-anchor-custody',
    name: '@proof-carrying-workflows/suite-anchor-custody',
    exports: [
      'SUITE_ANCHOR_PUBLICATION_FORMAT',
      'SuiteAnchorCustodyError',
      'canonicalSuiteAnchorProviderReceipt',
      'canonicalSuiteAnchorPublication',
      'computeSuiteAnchorPublicationDigest',
      'computeSuiteCheckpointAnchorDigest',
      'verifyHistoricalSuiteAnchorPublicationChain',
      'verifySuiteAnchorPublication',
      'verifySuiteAnchorPublicationChain',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/suite-anchor-custody/contracts',
      exports: [
        'SUITE_ANCHOR_PUBLICATION_FORMAT',
        'buildSuiteAnchorPublication',
        'canonicalSuiteAnchorProviderReceipt',
        'canonicalSuiteAnchorPublication',
        'computeSuiteAnchorPublicationDigest',
        'computeSuiteCheckpointAnchorDigest',
      ],
    }, {
      name: '@proof-carrying-workflows/suite-anchor-custody/verification',
      exports: [
        'verifyHistoricalSuiteAnchorPublicationChain',
        'verifySuiteAnchorPublication',
        'verifySuiteAnchorPublicationChain',
      ],
    }, {
      name: '@proof-carrying-workflows/suite-anchor-custody/publication',
      exports: ['createSuiteAnchorPublication', 'publishSuiteAnchorPublication'],
    }],
  },
  {
    directory: 'packages/runtime/custody-adapters/git-repository',
    name: '@proof-carrying-workflows/git-repository-custody-adapter',
    exports: [
      'GIT_REPOSITORY_CUSTODY_PROVIDER_KIND',
      'GIT_REPOSITORY_CUSTODY_PROVIDER_SCOPE',
      'GitRepositoryCustodyError',
      'canonicalGitRepositoryPublicationReceipt',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/git-repository-custody-adapter/contracts',
      exports: [
        'GIT_REPOSITORY_CUSTODY_PROVIDER_KIND',
        'GIT_REPOSITORY_CUSTODY_PROVIDER_SCOPE',
        'canonicalGitRepositoryPublicationReceipt',
      ],
    }, {
      name: '@proof-carrying-workflows/git-repository-custody-adapter/publication',
      exports: ['publishSuiteAnchorToGit'],
    }],
  },
  {
    directory: 'packages/runtime/custody-adapters/github-repository',
    name: '@proof-carrying-workflows/github-repository-custody-adapter',
    exports: [
      'GITHUB_REPOSITORY_CUSTODY_BRANCH',
      'GITHUB_REPOSITORY_CUSTODY_PROVIDER_KIND',
      'GITHUB_REPOSITORY_CUSTODY_PROVIDER_SCOPE',
      'GitHubRepositoryCustodyError',
      'canonicalGitHubRepositoryProtectionObservation',
      'canonicalGitHubRepositoryPublicationReceipt',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/github-repository-custody-adapter/contracts',
      exports: [
        'GITHUB_REPOSITORY_CUSTODY_BRANCH',
        'GITHUB_REPOSITORY_CUSTODY_PROVIDER_KIND',
        'GITHUB_REPOSITORY_CUSTODY_PROVIDER_SCOPE',
        'canonicalGitHubRepositoryProtectionObservation',
        'canonicalGitHubRepositoryPublicationReceipt',
      ],
    }, {
      name: '@proof-carrying-workflows/github-repository-custody-adapter/inspection',
      exports: ['inspectGitHubRepositoryProtection'],
    }, {
      name: '@proof-carrying-workflows/github-repository-custody-adapter/publication',
      exports: ['publishSuiteAnchorToGitHub'],
    }],
  },
  {
    directory: 'packages/runtime/signer-adapters/macos-keychain',
    name: '@proof-carrying-workflows/macos-keychain-signer-adapter',
    exports: [
      'MACOS_KEYCHAIN_CUSTODY_MODEL',
      'MacosKeychainSignerError',
      'buildMacosKeychainKeyReference',
      'canonicalMacosKeychainKeyReference',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/macos-keychain-signer-adapter/contracts',
      exports: [
        'MACOS_KEYCHAIN_CUSTODY_MODEL',
        'buildMacosKeychainKeyReference',
        'canonicalMacosKeychainKeyReference',
      ],
    }, {
      name: '@proof-carrying-workflows/macos-keychain-signer-adapter/key-lifecycle',
      exports: [
        'createMacosKeychainKey',
        'deleteMacosKeychainKey',
        'importMacosKeychainKey',
        'inspectMacosKeychainKey',
      ],
    }, {
      name: '@proof-carrying-workflows/macos-keychain-signer-adapter/signing',
      exports: ['createMacosKeychainSigner'],
    }],
  },
  {
    directory: 'packages/profiles/craft-plugin/profile',
    name: '@proof-carrying-workflows/craft-plugin-profile',
    exports: [
      'CraftProfileError',
      'buildDomainAuthorityPayload',
      'computeAdoptionConfigDigest',
      'computeCraftPluginProfileDigest',
      'computeDomainAuthorityDigest',
      'getCraftPluginProfile',
      'validateAdoptionConfig',
      'validateAdoptionReport',
      'validateCraftPluginProfile',
      'validateDomainAuthorityPayload',
      'validateReportAgainstAdoptionConfig',
      'validateTypedSelector',
      'verifyRecipeCommitmentsAgainstReport',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/craft-plugin-profile/inspection',
      exports: ['inspectCraftPluginTarget', 'verifyResultCandidateCommitments'],
    }],
  },
  {
    directory: 'packages/profiles/craft-plugin/release-version',
    name: '@proof-carrying-workflows/craft-plugin-release-version',
    exports: [
      'CraftSinceError',
      'computeCraftReleaseVersionPolicyDigest',
      'evaluateCraftSinceConsistency',
      'evaluateCraftSinceCurrentness',
      'observeCraftReleaseStrategySignals',
      'validateCraftReleaseVersionPolicy',
      'validateCraftSinceEvaluation',
    ],
  },
  {
    directory: 'packages/profiles/craft-plugin/evidence',
    name: '@proof-carrying-workflows/craft-plugin-evidence',
    exports: [
      'CraftEvidenceError',
      'bindCraftEvidenceAuthority',
      'computeCraftExecutionAuthorityDigest',
      'digestCraftEvidenceRecord',
      'materializeCraftEvidenceProposal',
      'validateCraftEvidenceProposal',
      'validateCraftEvidenceResolution',
      'validateCraftExecutionAuthority',
      'validateCraftExecutionBinding',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/craft-plugin-evidence/inspection',
      exports: ['inspectCraftEvidenceResolution'],
    }],
  },
  {
    directory: 'packages/profiles/craft-plugin/suite-store',
    name: '@proof-carrying-workflows/craft-plugin-suite-store',
    exports: [
      'CraftSuiteStoreError',
      'buildCraftDomainClaim',
      'buildCraftSuiteProposal',
      'buildCraftWorkflowExpectationSet',
      'computeCraftDomainClaimDigest',
      'computeCraftDomainResultReferenceDigest',
      'computeCraftSuitePolicyDigest',
      'computeCraftSuiteProposalDigest',
      'deriveCraftPluginTargetIdentity',
      'getCraftSuitePolicy',
      'validateCraftCurrentAssertion',
      'validateCraftSuitePolicy',
      'validateCraftSuiteProposal',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/craft-plugin-suite-store/contracts',
      exports: ['buildCraftDomainClaim', 'buildCraftSuiteProposal', 'validateCraftSuiteProposal'],
    }, {
      name: '@proof-carrying-workflows/craft-plugin-suite-store/inspection',
      exports: ['compareCraftLifecycleRecords'],
    }],
  },
  {
    directory: 'packages/profiles/craft-plugin/quality-gate',
    name: '@proof-carrying-workflows/craft-plugin-quality-gate',
    exports: [
      'CraftQualityGateError',
      'buildCraftQualityGateClaimBundle',
      'validateCraftQualityGateClaimBundle',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/craft-plugin-quality-gate/contracts',
      exports: ['buildCraftQualityGateClaimBundle', 'validateCraftQualityGateClaimBundle'],
    }],
  },
  {
    directory: 'validation/scenarios/craft-plugin/orchestration',
    name: '@proof-carrying-workflows/craft-plugin-orchestration',
    exports: [
      'CraftOrchestrationError',
      'createAssessmentHandoff',
      'createAssessmentValidationReport',
      'runCraftPluginAssessmentPilot',
      'validateAssessmentHandoff',
      'validateAssessmentValidationReport',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/craft-plugin-orchestration/verification',
      exports: ['verifyStoredAssessmentRunOffline'],
    }],
    bins: ['pcw-craft-assessment-smoke'],
  },
  {
    directory: 'validation/scenarios/craft-plugin/evidence',
    name: '@proof-carrying-workflows/craft-plugin-evidence-validation',
    exports: [
      'CraftEvidenceValidationError',
      'runSyntheticCraftEvidencePilot',
      'syntheticAdoptionConfig',
      'validateSyntheticCraftEvidenceHandoff',
    ],
  },
  {
    directory: 'validation/scenarios/external-runtime',
    name: '@proof-carrying-workflows/external-runtime-validation',
    exports: [
      'FakeEngineAdapter',
      'createFakeRuntimeFixture',
      'runFakeExternalRuntimeScenario',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/external-runtime-validation/docker-pilot',
      exports: ['inspectDockerPilotRequest', 'inspectPilotCleanupState', 'runOptInDockerPilot', 'validatePilotScenarioOutcomes'],
    }],
  },
  {
    directory: 'integrations/agent-ci',
    name: '@proof-carrying-workflows/agent-ci-integrations',
    assets: [
      'README.md',
      'ci/github-actions/verify-existing-run.yml',
      'skill/proof-carrying-workflows/SKILL.md',
      'skill/proof-carrying-workflows/agents/openai.yaml',
    ],
  },
  {
    directory: 'specifications/audit',
    name: '@proof-carrying-workflows/audit',
    specification: true,
  },
  {
    directory: 'specifications/documentation',
    name: '@proof-carrying-workflows/documentation',
    specification: true,
  },
  {
    directory: 'specifications/localization',
    name: '@proof-carrying-workflows/localization',
    specification: true,
  },
  {
    directory: 'specifications/release',
    name: '@proof-carrying-workflows/release',
    specification: true,
  },
  {
    directory: 'validation/scenarios/audit-container',
    name: '@proof-carrying-workflows/audit-container',
    bins: ['pcw-audit-container-determinism', 'pcw-audit-container-smoke'],
  },
  {
    directory: 'validation/scenarios/suite-store-governance',
    name: '@proof-carrying-workflows/suite-store-governance-validation',
    exports: [
      'SuiteGovernanceScenarioError',
      'asSuiteGovernanceScenarioError',
      'computeSelfGovernanceScenarioPolicyDigest',
      'getSelfGovernanceScenarioPolicy',
      'historicalExpectations',
      'validateSelfGovernanceScenarioPolicy',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/suite-store-governance-validation/offline',
      exports: ['buildHistoricalExpectationSet', 'verifyHistoricalScenarioStore'],
    }, {
      name: '@proof-carrying-workflows/suite-store-governance-validation/self-smoke',
      exports: ['runPcwSelfGovernanceScenario'],
    }, {
      name: '@proof-carrying-workflows/suite-store-governance-validation/fanout',
      exports: ['runDisposableBaseFanoutScenario'],
    }],
    bins: ['pcw-suite-store-self-smoke'],
  },
  {
    directory: 'validation/scenarios/suite-anchor-custody',
    name: '@proof-carrying-workflows/suite-anchor-custody-validation',
    exports: [
      'LOCAL_CUSTODY_PREFLIGHT_LIMITATIONS',
      'SuiteAnchorCustodyScenarioError',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/suite-anchor-custody-validation/offline',
      exports: ['verifyLocalCustodyPreflightOffline'],
    }, {
      name: '@proof-carrying-workflows/suite-anchor-custody-validation/preflight',
      exports: ['runLocalSuiteAnchorCustodyPreflight'],
    }],
  },
  {
    directory: 'validation/scenarios/remote-anchor-custody',
    name: '@proof-carrying-workflows/remote-anchor-custody-validation',
    exports: [
      'REMOTE_ANCHOR_CUSTODY_LIMITATIONS',
      'runInjectedRemoteAnchorCustodyScenario',
    ],
    subpaths: [{
      name: '@proof-carrying-workflows/remote-anchor-custody-validation/scenario',
      exports: ['runInjectedRemoteAnchorCustodyScenario'],
    }],
  },
]);

const IMPORT_PATTERN = /(?:import|export)\s+(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/gu;

function npmEnvironment(cache) {
  return {
    ...process.env,
    npm_config_audit: 'false',
    npm_config_cache: cache,
    npm_config_fund: 'false',
    npm_config_offline: 'true',
    npm_config_update_notifier: 'false',
  };
}

export function validatePackageIsolationInventory(workspaces, packages) {
  assert.ok(Array.isArray(workspaces), 'package.json workspaces must be an array');
  assert.ok(Array.isArray(packages), 'package-isolation packages must be an array');
  assert.equal(new Set(workspaces).size, workspaces.length, 'package.json workspaces contain duplicate directories');

  const directories = packages.map(({directory}) => directory);
  const names = packages.map(({name}) => name);
  assert.equal(new Set(directories).size, directories.length, 'package-isolation inventory contains duplicate directories');
  assert.equal(new Set(names).size, names.length, 'package-isolation inventory contains duplicate package names');
  assert.deepEqual(
    [...directories].sort(),
    [...workspaces].sort(),
    'package-isolation inventory must exactly match package.json workspaces',
  );
}

async function runNpm(argumentsList, {cwd = root, cache}) {
  return execFileAsync('npm', argumentsList, {
    cwd,
    encoding: 'utf8',
    env: npmEnvironment(cache),
    maxBuffer: 16 * 1024 * 1024,
    timeout: 60_000,
  });
}

async function filesBelow(directory) {
  const result = [];
  for (const entry of await readdir(directory, {withFileTypes: true})) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) result.push(...await filesBelow(path));
    else if (entry.isFile()) result.push(path);
  }
  return result;
}

function installedPackagePath(consumer, packageName) {
  return join(consumer, 'node_modules', ...packageName.split('/'));
}

async function validateInstalledImports(packageRoot, manifest) {
  const declared = new Set(Object.keys(manifest.dependencies ?? {}));
  for (const file of (await filesBelow(packageRoot)).filter((path) => path.endsWith('.mjs'))) {
    const source = await readFile(file, 'utf8');
    for (const match of source.matchAll(IMPORT_PATTERN)) {
      const specifier = match[1] ?? match[2];
      if (specifier.startsWith('.')) {
        const target = resolve(dirname(file), specifier);
        assert.ok(
          target === packageRoot || target.startsWith(`${packageRoot}${sep}`),
          `${manifest.name} escapes its installed package through ${specifier}`,
        );
      } else if (specifier.startsWith('@proof-carrying-workflows/')) {
        const dependencyName = specifier.split('/').slice(0, 2).join('/');
        assert.ok(declared.has(dependencyName), `${manifest.name} does not declare ${dependencyName}`);
      }
    }
  }
}

async function validateLibraryImport(consumer, name, expectedExports) {
  const source = `
    const module = await import(${JSON.stringify(name)});
    const expected = ${JSON.stringify(expectedExports)};
    for (const name of expected) {
      if (!(name in module)) throw new Error('missing export: ' + name);
    }
  `;
  await execFileAsync(process.execPath, ['--input-type=module', '--eval', source], {
    cwd: consumer,
    encoding: 'utf8',
    env: process.env,
    maxBuffer: 1024 * 1024,
    timeout: 10_000,
  });
}

async function main() {
  const rootManifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  validatePackageIsolationInventory(rootManifest.workspaces, PACKAGES);
  const temporaryRoot = await realpath(await mkdtemp(join(tmpdir(), 'pcw-package-isolation.')));
  const packs = join(temporaryRoot, 'packs');
  const cache = join(temporaryRoot, 'npm-cache');
  let importedPackages = 0;
  let linkedBins = 0;
  let summary;

  try {
    await mkdir(packs, {recursive: true});
    const tarballs = new Map();
    const sourceManifests = new Map();
    for (const packageDefinition of PACKAGES) {
      const {stdout} = await runNpm([
        'pack',
        '--json',
        '--pack-destination',
        packs,
        join(root, packageDefinition.directory),
      ], {cache});
      const packed = JSON.parse(stdout);
      assert.equal(packed.length, 1);
      tarballs.set(packageDefinition.name, join(packs, packed[0].filename));
      sourceManifests.set(
        packageDefinition.name,
        JSON.parse(await readFile(join(root, packageDefinition.directory, 'package.json'), 'utf8')),
      );
    }

    function runtimeClosure(packageName, names = new Set()) {
      if (names.has(packageName)) return names;
      names.add(packageName);
      for (const dependency of Object.keys(sourceManifests.get(packageName).dependencies ?? {})) {
        assert.ok(tarballs.has(dependency), `missing internal package tarball for ${dependency}`);
        runtimeClosure(dependency, names);
      }
      return names;
    }

    for (const [index, packageDefinition] of PACKAGES.entries()) {
      const consumer = join(temporaryRoot, `consumer-${index}`);
      await mkdir(consumer, {recursive: true});
      await writeFile(join(consumer, 'package.json'), JSON.stringify({
        name: `pcw-isolated-consumer-${index}`,
        private: true,
        type: 'module',
      }));
      const installationTarballs = [...runtimeClosure(packageDefinition.name)]
        .map((name) => tarballs.get(name));
      await runNpm([
        'install',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        '--package-lock=false',
        ...installationTarballs,
      ], {cwd: consumer, cache});

      const packageRoot = installedPackagePath(consumer, packageDefinition.name);
      const manifest = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
      assert.equal(manifest.name, packageDefinition.name);
      assert.equal(manifest.private, true);
      await validateInstalledImports(packageRoot, manifest);

      if (packageDefinition.exports !== undefined) {
        await validateLibraryImport(
          consumer,
          packageDefinition.name,
          packageDefinition.exports,
        );
        importedPackages += 1;
      }
      for (const subpath of packageDefinition.subpaths ?? []) {
        await validateLibraryImport(consumer, subpath.name, subpath.exports);
      }
      if (packageDefinition.specification === true) {
        await access(join(packageRoot, 'README.md'));
        await access(join(packageRoot, 'workflow.md'));
        assert.equal(manifest.exports, undefined);
      }
      if (packageDefinition.assets !== undefined) {
        assert.deepEqual(manifest.files, packageDefinition.assets);
        assert.equal(manifest.exports, undefined);
        assert.equal(manifest.bin, undefined);
        for (const asset of packageDefinition.assets) await access(join(packageRoot, asset));
      }
      for (const binary of packageDefinition.bins ?? []) {
        await access(join(consumer, 'node_modules', '.bin', binary));
        linkedBins += 1;
      }
    }

    summary = {
      binsLinked: linkedBins,
      librariesImported: importedPackages,
      packagesInstalledOffline: PACKAGES.length,
      packagesPacked: tarballs.size,
      temporaryResourcesCleaned: true,
    };
  } finally {
    await rm(temporaryRoot, {recursive: true, force: true});
  }

  process.stdout.write(`${JSON.stringify(summary)}\n`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
