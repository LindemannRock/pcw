/** @copyright Copyright (c) 2026 LindemannRock */
import {lstat, realpath} from 'node:fs/promises';
import {isAbsolute, join, resolve} from 'node:path';
import {canonicalize} from '@proof-carrying-workflows/kernel';
import {
  buildDomainAuthorityPayload,
  validateAdoptionConfig,
  validateCraftPluginProfile,
  validateDomainAuthorityPayload,
  validateReportAgainstAdoptionConfig,
  verifyRecipeCommitmentsAgainstReport,
} from '@proof-carrying-workflows/craft-plugin-profile';
import {inspectExecutable} from '@proof-carrying-workflows/evidence/inspection';
import {EXECUTION_CONTRACT, RESOLUTION_FORMAT, VERSION} from './constants.mjs';
import {asCraftEvidenceError, CraftEvidenceError} from './errors.mjs';
import {validateCraftEvidenceResolution} from './contracts.mjs';
import {canonicalEqual, exact, requireValue} from './structure.mjs';

const CONTROL = /[\u0000-\u001f\u007f]/u;
const POSIX_ABSOLUTE = /^\/(?:[^\u0000-\u001f\u007f\\/]+(?:\/|$))*$/u;

async function canonicalDirectory(path) {
  requireValue(typeof path === 'string' && isAbsolute(path) && resolve(path) === path && !CONTROL.test(path), 'craft-evidence.execution-invalid');
  const stats = await lstat(path).catch(() => null);
  requireValue(stats?.isDirectory() && !stats.isSymbolicLink() && await realpath(path).catch(() => null) === path, 'craft-evidence.execution-invalid');
  return path;
}

function containerPath(path) {
  requireValue(typeof path === 'string' && POSIX_ABSOLUTE.test(path) && path !== '/' && !path.split('/').some((part, index) => index > 0 && (part === '.' || part === '..' || part === '')), 'craft-evidence.execution-invalid');
  return path;
}

function validateCommon(selection) {
  requireValue(typeof selection.recipeId === 'string' && typeof selection.workingDirectory === 'string');
  requireValue(selection.environment !== null && typeof selection.environment === 'object' && !Array.isArray(selection.environment));
  requireValue(Number.isSafeInteger(selection.timeoutMilliseconds) && Number.isSafeInteger(selection.maxOutputBytes));
}

function rebuild({profile, config, report, authority}) {
  const expected = buildDomainAuthorityPayload({
    profile,
    adoptionConfig: config,
    report,
    workflowId: authority.selection.workflowId,
    phase: authority.selection.phase,
    mode: authority.selection.mode,
    completionIntent: authority.selection.completionIntent,
    meaningfulTests: authority.selection.meaningfulTests,
    requiredCheckRecipeIds: authority.requiredCheckRecipeIds,
    externalCoordinationDecisions: authority.externalCoordination.map(({id, status, evidenceDigest}) => ({id, status, evidenceDigest})),
  });
  requireValue(canonicalEqual(authority, expected), 'craft-evidence.cross-binding-mismatch');
}

/**
 * Resolve explicit recipe launchers read-only. The returned absolute paths form a
 * process-local plan input and are not a portable authorization artifact.
 */
export async function inspectCraftEvidenceResolution({
  targetPath,
  profile,
  adoptionConfig,
  adoptionReport,
  domainAuthority,
  selections,
}) {
  try {
    const target = await canonicalDirectory(targetPath);
    const normalizedProfile = validateCraftPluginProfile(profile);
    const config = validateAdoptionConfig(adoptionConfig);
    const report = validateReportAgainstAdoptionConfig(adoptionReport, config);
    const authority = validateDomainAuthorityPayload(domainAuthority);
    rebuild({profile: normalizedProfile, config, report, authority});
    verifyRecipeCommitmentsAgainstReport({authorityPayload: authority, adoptionConfig: config, report});
    requireValue(Array.isArray(selections) && selections.length === authority.requiredCheckRecipeIds.length);
    const bySelection = new Map();
    for (const selection of selections) {
      validateCommon(selection);
      requireValue(!bySelection.has(selection.recipeId));
      bySelection.set(selection.recipeId, selection);
    }
    const recipes = new Map(config.checkRecipes.map((recipe) => [recipe.id, recipe]));
    const checks = [];
    const runnerLimitations = [];
    for (const recipeId of authority.requiredCheckRecipeIds) {
      const recipe = recipes.get(recipeId);
      const selection = bySelection.get(recipeId);
      requireValue(recipe !== undefined && selection !== undefined && recipe.evidenceEligible && recipe.classification !== 'mutating-action', 'craft-evidence.execution-invalid');
      let argumentsList;
      if (recipe.runner === 'candidate-file') {
        exact(selection, ['recipeId', 'executablePath', 'workingDirectory', 'environment', 'timeoutMilliseconds', 'maxOutputBytes'], 'craft-evidence.execution-invalid');
        const expectedPath = join(target, ...recipe.candidateInputs[0].pattern.split('/'));
        requireValue(selection.executablePath === expectedPath, 'craft-evidence.execution-invalid');
        argumentsList = recipe.argv.slice(1);
        runnerLimitations.push({id: recipeId, boundary: 'top-level-candidate-file-only'});
      } else {
        exact(selection, ['recipeId', 'executablePath', 'workingDirectory', 'environment', 'timeoutMilliseconds', 'maxOutputBytes', 'containerPaths'], 'craft-evidence.execution-invalid');
        exact(selection.containerPaths, ['target', 'workspace'], 'craft-evidence.execution-invalid');
        containerPath(selection.containerPaths.target);
        containerPath(selection.containerPaths.workspace);
        argumentsList = recipe.argv.map((token) => token === '{target}'
          ? selection.containerPaths.target
          : token === '{workspace}' ? selection.containerPaths.workspace : token);
        requireValue(!argumentsList.some((token) => /\{[^}]+\}/u.test(token)), 'craft-evidence.execution-invalid');
        runnerLimitations.push({id: recipeId, boundary: 'host-launcher-and-argv-only'});
      }
      const executable = await inspectExecutable(selection.executablePath);
      const resolvedCheck = {
        id: recipeId,
        runner: recipe.runner,
        executable,
        arguments: argumentsList,
        workingDirectory: selection.workingDirectory,
        environment: selection.environment,
        timeoutMilliseconds: selection.timeoutMilliseconds,
        maxOutputBytes: selection.maxOutputBytes,
      };
      if (recipe.runner === 'ddev') resolvedCheck.containerPaths = selection.containerPaths;
      checks.push(canonicalize(resolvedCheck));
    }
    return validateCraftEvidenceResolution(canonicalize({
      format: RESOLUTION_FORMAT,
      version: VERSION,
      executionContract: EXECUTION_CONTRACT,
      targetPath: target,
      baselineSnapshot: authority.repository.initialSnapshot,
      recipeIds: [...authority.requiredCheckRecipeIds],
      checks,
      runnerLimitations,
    }), config, authority);
  } catch (error) {
    throw asCraftEvidenceError(error, 'craft-evidence.execution-invalid');
  }
}
