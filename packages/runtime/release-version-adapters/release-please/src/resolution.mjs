/** @copyright Copyright (c) 2026 LindemannRock */
import {digestReleaseVersionRecord, createReleaseVersionResolution} from '@proof-carrying-workflows/release-version-resolution';

import {releasePleaseToolResultDigest, validateReleasePleaseToolResult} from './contracts.mjs';
import {inspectReleasePleaseCandidate, inspectReleasePleaseCandidateForTest} from './inspection.mjs';
import {ReleasePleaseAdapterError} from './errors.mjs';

async function resolve(options, inspectCandidate) {
  const {officialProjector = null, ...inspectionOptions} = options;
  const {input, candidate} = await inspectCandidate(inspectionOptions);
  const common = {id: `${inspectionOptions.selection.id}-resolution`, selection: inspectionOptions.selection, candidate};
  const additionalDependencies = [
    {kind: 'official-tool-input', digest: input.inputDigest},
    {kind: 'release-please-behavior', digest: input.versioningBehaviorDigest},
  ];
  if (input.relevantUncommittedPaths.length > 0) {
    return createReleaseVersionResolution({...common, status: 'hold', holdReasons: ['relevant-uncommitted-changes'], additionalDependencies});
  }
  if (typeof officialProjector !== 'function') {
    return createReleaseVersionResolution({...common, status: 'hold', holdReasons: ['official-tool-result-required'], additionalDependencies});
  }
  let rawResult;
  try { rawResult = await officialProjector(structuredClone(input)); } catch { throw new ReleasePleaseAdapterError('official-tool.failed'); }
  const toolResult = validateReleasePleaseToolResult(rawResult, input.inputDigest, input.expectedTool);
  const commitIds = new Set(input.commits.map(({id}) => id));
  if (toolResult.result.commitClassifications.length !== commitIds.size || toolResult.result.commitClassifications.some(({commitId}) => !commitIds.delete(commitId)) || commitIds.size !== 0) throw new ReleasePleaseAdapterError('official-tool.commit-range-mismatch');
  if (toolResult.result.breakingChangeInputs.some((commitId) => !input.commits.some(({id}) => id === commitId))) throw new ReleasePleaseAdapterError('official-tool.breaking-input-mismatch');
  if (input.releaseAs !== null && toolResult.result.version !== input.releaseAs) throw new ReleasePleaseAdapterError('official-tool.release-as-mismatch');
  const toolDigest = releasePleaseToolResultDigest(toolResult, input.inputDigest, input.expectedTool);
  return createReleaseVersionResolution({
    ...common,
    status: 'resolved',
    authority: toolResult.result.authority,
    resolvedVersion: toolResult.result.version,
    evidence: {kind: toolResult.result.authority === 'authoritative' ? 'generated-release-candidate' : 'official-tool-projection', digest: toolResult.evidenceDigest},
    additionalDependencies: [
      ...additionalDependencies,
      {kind: 'official-tool-result', digest: toolDigest},
      {kind: 'authoritative-generated-result', digest: digestReleaseVersionRecord(toolResult.result.generatedCandidateEvidence)},
    ],
  });
}

export async function resolveReleasePleaseVersion(options) {
  return resolve(options, inspectReleasePleaseCandidate);
}

// Deliberately absent from the package index. This exposes only a package-local
// seam for exercising the hardened Git adapter's existing mutation test control.
export async function resolveReleasePleaseVersionForTest(options, captureWorkingTree) {
  return resolve(options, (inspectionOptions) => inspectReleasePleaseCandidateForTest(inspectionOptions, captureWorkingTree));
}
