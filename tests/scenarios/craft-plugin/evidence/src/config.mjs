/** @copyright Copyright (c) 2026 LindemannRock */
export function syntheticAdoptionConfig() {
  const ddev = (id, command, classification = 'mutating-action') => ({
    id,
    classification,
    runner: 'ddev',
    argv: ['exec', '--raw', '--dir', '{target}', 'composer', command],
    requiredWhen: 'style-repair-only',
    evidenceEligible: false,
    candidateDefinitionTrust: 'bind-composer-script-closure-before-authority',
    candidateInputs: [],
  });
  return {
    format: 'proof-carrying-workflows.craft-plugin-adoption',
    version: '1',
    id: 'synthetic-craft-evidence',
    records: {
      canonical: {
        audit: {preRelease: '.internal/audit/pre-release.md', postRelease: '.internal/audit/post-release.md', legacy: '.internal/audit.md'},
        documentation: {status: '.internal/docs/audit.md', sourceInventory: '.internal/docs/source-inventory.md'},
        localization: {status: '.internal/translations.md'},
        release: {checklist: '.internal/release-checklist.md'},
        planning: {todo: '.internal/todo.md', plan: '.internal/plan.md'},
      },
      conditional: [],
      externalCoordination: [],
    },
    selectors: {
      productSource: [{type: 'glob', pattern: 'src/**'}, {type: 'glob', pattern: 'tests/**'}],
      documentation: [{type: 'literal', pattern: 'README.md'}],
      localizationResources: [{type: 'glob', pattern: 'src/translations/en/*.php'}],
      publicMetadata: [{type: 'literal', pattern: 'composer.json'}, {type: 'literal', pattern: 'README.md'}],
    },
    localization: {
      locales: [{id: 'en', state: 'required'}],
      resources: [{locale: 'en', selector: {type: 'glob', pattern: 'src/translations/en/*.php'}}],
    },
    workflowPolicy: {
      audit: {phases: ['pre-release', 'post-release'], lifecycle: ['main-audit', 'separate-fix-session', 'independent-revalidation'], statusAuthority: 'main-workflow-only'},
      documentation: {modes: ['review-only', 'authorized-update', 'create', 'change-triggered'], sourceTruth: 'product-source', writerBoundary: 'documentation-only', completion: 'independent-semantic-revalidation', statusAuthority: 'main-workflow-only'},
      localization: {modes: ['bootstrap', 'review-repair', 'authorized-update', 'change-triggered', 'read-only-audit'], evidenceKinds: ['structural', 'semantic'], sourceTruth: 'declared-source-and-call-sites', writerBoundary: 'localization-only', completion: 'structural-and-independent-semantic-revalidation', statusAuthority: 'main-workflow-only'},
      release: {modes: ['normal-package', 'first-public', 'store-listing-update'], states: ['readiness', 'publication-authorization', 'publication', 'post-publication-verification'], readinessBoundary: 'candidate-specific', publicationBoundary: 'separate-authority', statusAuthority: 'main-workflow-only'},
    },
    sharedPackages: [],
    checkRecipes: [
      ddev('composer-ci', 'ci'),
      ddev('composer-ci-full', 'ci:full'),
      ddev('composer-quality-gate', 'quality-gate'),
      ddev('composer-fix-cs', 'fix-cs'),
      {
        id: 'act-quality-gates', classification: 'checkpoint', runner: 'candidate-file',
        argv: ['{target}/scripts/act-quality-gates'], requiredWhen: 'push-merge-release', evidenceEligible: true,
        candidateDefinitionTrust: 'bind-candidate-file-before-authority', candidateInputs: [{type: 'literal', pattern: 'scripts/act-quality-gates'}],
      },
      {
        id: 'fixture-local-check', classification: 'check', runner: 'candidate-file',
        argv: ['{target}/checks/fixture-check'], requiredWhen: 'always', evidenceEligible: true,
        candidateDefinitionTrust: 'bind-candidate-file-before-authority', candidateInputs: [{type: 'literal', pattern: 'checks/fixture-check'}],
      },
    ],
  };
}
