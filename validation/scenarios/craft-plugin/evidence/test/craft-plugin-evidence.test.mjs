import assert from 'node:assert/strict';
import {mkdtemp, readdir, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {
  buildDomainAuthorityPayload,
  computeAdoptionConfigDigest,
} from '@proof-carrying-workflows/craft-plugin-profile';
import {computeCraftExecutionAuthorityDigest} from '@proof-carrying-workflows/craft-plugin-evidence';

import {runSyntheticCraftEvidencePilot} from '../src/run.mjs';

async function isolated(testBody) {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'pcw-craft-evidence-test.')));
  try {
    await testBody(parent);
    assert.deepEqual(await readdir(parent), []);
  } finally {
    await rm(parent, {recursive: true, force: true});
  }
}

test('synthetic local-process vertical accepts a passing exact check', async () => isolated(async (parent) => {
  const result = await runSyntheticCraftEvidencePilot({temporaryParent: parent});
  assert.equal(result.run.state, 'validated');
  assert.equal(result.evaluationDecision, 'accept');
  assert.equal(result.evidenceResult, 'pass');
  assert.equal(result.bindings.simulatedExternallyRetainedHeadDigest, result.run.headEventDigest);
  assert.equal(result.limitations.ddevRuntimeProvenance, false);
  assert.equal(stableStringify(result).includes(parent), false);
}));

test('ordinary nonzero exit is valid negative evidence and a technical evaluation reject', async () => isolated(async (parent) => {
  const result = await runSyntheticCraftEvidencePilot({temporaryParent: parent, outcome: 'fail'});
  assert.equal(result.run.state, 'validated');
  assert.equal(result.evaluationDecision, 'reject');
  assert.equal(result.evidenceResult, 'fail');
}));

test('out-of-scope candidate change is evaluated as reject, not a runner error', async () => isolated(async (parent) => {
  const result = await runSyntheticCraftEvidencePilot({temporaryParent: parent}, {
    afterCandidateChange: async (fixture) => writeFile(join(fixture.repositoryPath, 'outside.txt'), 'outside\n'),
  });
  assert.equal(result.run.state, 'validated');
  assert.equal(result.evaluationDecision, 'reject');
  assert.equal(result.evidenceResult, 'pass');
}));

test('forged resolution argv is rejected before run start', async () => isolated(async (parent) => {
  await assert.rejects(
    runSyntheticCraftEvidencePilot({temporaryParent: parent}, {
      transformResolution(resolution) {
        resolution.checks[0].arguments.push('--injected');
        return resolution;
      },
    }),
    (error) => error.code === 'craft-evidence.execution-invalid',
  );
}));

test('resolution validation rejects evidence-incompatible environment and limits', async () => isolated(async (parent) => {
  await assert.rejects(
    runSyntheticCraftEvidencePilot({temporaryParent: parent}, {
      transformResolution(resolution) {
        resolution.checks[0].environment['INVALID-KEY'] = 'value';
        resolution.checks[0].timeoutMilliseconds = 0;
        return resolution;
      },
    }),
    (error) => error.code === 'craft-evidence.execution-invalid',
  );
}));

test('resolution rejects credential-shaped environment names while retaining benign exact env', async () => isolated(async (parent) => {
  await assert.rejects(
    runSyntheticCraftEvidencePilot({temporaryParent: parent}, {
      transformResolution(resolution) {
        resolution.checks[0].environment.DEPLOY_API_KEY = 'not-retained';
        return resolution;
      },
    }),
    (error) => error.code === 'craft-evidence.execution-invalid',
  );
  const result = await runSyntheticCraftEvidencePilot({temporaryParent: parent, outcome: 'pass'});
  assert.equal(result.run.state, 'validated');
}));

test('raw-plan substitution is rejected by external binding', async () => isolated(async (parent) => {
  await assert.rejects(
    runSyntheticCraftEvidencePilot({temporaryParent: parent}, {
      transformBindingInputs(input) {
        input.plan.checks[0].environment.EXTRA = 'substituted';
        return input;
      },
    }),
    (error) => error.code === 'craft-evidence.binding-mismatch',
  );
}));

test('invalid raw plan is rejected even if its proposal summary remains externally anchored', async () => isolated(async (parent) => {
  await assert.rejects(
    runSyntheticCraftEvidencePilot({temporaryParent: parent}, {
      transformBindingInputs(input) {
        input.plan.checks[0].workingDirectory = '../escape';
        return input;
      },
    }),
    (error) => error.code === 'craft-evidence.input-invalid',
  );
}));

test('anchor input is exact and rejects unknown fields', async () => isolated(async (parent) => {
  await assert.rejects(
    runSyntheticCraftEvidencePilot({temporaryParent: parent}, {
      transformBindingInputs(input) {
        input.externalAnchors.untrusted = true;
        return input;
      },
    }),
    (error) => error.code === 'craft-evidence.input-invalid',
  );
}));

test('self-consistent substituted Craft config/report/domain cannot reuse authority A anchor', async () => isolated(async (parent) => {
  await assert.rejects(
    runSyntheticCraftEvidencePilot({temporaryParent: parent}, {
      transformBindingInputs(input) {
        const craftA = input.proposal.craft;
        const configB = structuredClone(craftA.adoptionConfig);
        configB.id = 'synthetic-craft-evidence-b';
        const reportB = structuredClone(craftA.adoptionReport);
        reportB.adoptionConfigId = configB.id;
        reportB.adoptionConfigDigest = computeAdoptionConfigDigest(configB);
        const authorityA = craftA.domainAuthority;
        const authorityB = buildDomainAuthorityPayload({
          profile: craftA.profile,
          adoptionConfig: configB,
          report: reportB,
          workflowId: authorityA.selection.workflowId,
          phase: authorityA.selection.phase,
          mode: authorityA.selection.mode,
          completionIntent: authorityA.selection.completionIntent,
          meaningfulTests: authorityA.selection.meaningfulTests,
          requiredCheckRecipeIds: authorityA.requiredCheckRecipeIds,
          externalCoordinationDecisions: authorityA.externalCoordination.map(({id, status, evidenceDigest}) => ({id, status, evidenceDigest})),
        });
        input.proposal.craft = {profile: craftA.profile, adoptionConfig: configB, adoptionReport: reportB, domainAuthority: authorityB};
        assert.notEqual(stableStringify(input.proposal.craft), stableStringify(craftA));
        return input;
      },
    }),
    (error) => error.code === 'craft-evidence.binding-mismatch',
  );
}));

test('candidate commitment drift after evidence is rejected and cleaned', async () => isolated(async (parent) => {
  await assert.rejects(
    runSyntheticCraftEvidencePilot({temporaryParent: parent}, {
      afterEvidence: async (fixture) => writeFile(join(fixture.repositoryPath, 'src/value.txt'), 'drift\n'),
    }),
    (error) => error.code === 'validation.candidate-drift',
  );
}));

test('distinct validator re-inspects candidate commitments instead of trusting implementer S1', async () => isolated(async (parent) => {
  const result = await runSyntheticCraftEvidencePilot({temporaryParent: parent}, {
    beforeValidation: async (fixture) => writeFile(join(fixture.repositoryPath, 'src/value.txt'), 'validator drift\n'),
  });
  assert.equal(result.run.state, 'validation-rejected');
  assert.equal(result.run.decision, 'invalid');
  assert.equal(result.evaluationDecision, null);
}));

test('post-submit handoff tampering is a validator rejection, not interruption', async () => isolated(async (parent) => {
  const result = await runSyntheticCraftEvidencePilot({temporaryParent: parent}, {
    transformValidatorHandoff(handoff) {
      handoff.binding.executionAuthority.executionContract = 'tampered';
      return handoff;
    },
  });
  assert.equal(result.run.state, 'validation-rejected');
  assert.equal(result.run.decision, 'invalid');
}));

test('submitted self-consistent Authority B cannot replace independently retained Authority A', async () => isolated(async (parent) => {
  const result = await runSyntheticCraftEvidencePilot({temporaryParent: parent}, {
    transformHandoffBeforeSubmission(handoff) {
      const executionA = handoff.binding.executionAuthority;
      const craftA = executionA.craft;
      const configB = structuredClone(craftA.adoptionConfig);
      configB.id = 'synthetic-submitted-authority-b';
      const reportB = structuredClone(craftA.adoptionReport);
      reportB.adoptionConfigId = configB.id;
      reportB.adoptionConfigDigest = computeAdoptionConfigDigest(configB);
      const authorityA = craftA.domainAuthority;
      const authorityB = buildDomainAuthorityPayload({
        profile: craftA.profile,
        adoptionConfig: configB,
        report: reportB,
        workflowId: authorityA.selection.workflowId,
        phase: authorityA.selection.phase,
        mode: authorityA.selection.mode,
        completionIntent: authorityA.selection.completionIntent,
        meaningfulTests: authorityA.selection.meaningfulTests,
        requiredCheckRecipeIds: authorityA.requiredCheckRecipeIds,
        externalCoordinationDecisions: authorityA.externalCoordination.map(({id, status, evidenceDigest}) => ({id, status, evidenceDigest})),
      });
      const executionB = {...executionA, craft: {profile: craftA.profile, adoptionConfig: configB, adoptionReport: reportB, domainAuthority: authorityB}};
      const executionAuthorityDigest = computeCraftExecutionAuthorityDigest(executionB);
      handoff.binding = {
        ...handoff.binding,
        executionAuthority: executionB,
        executionAuthorityDigest,
        runAuthority: {...handoff.binding.runAuthority, domainAuthorityDigest: executionAuthorityDigest},
      };
      return handoff;
    },
  });
  assert.equal(result.run.state, 'validation-rejected');
  assert.equal(result.run.decision, 'invalid');
  assert.equal(result.evaluationDecision, null);
}));

test('submitted run-like ID cannot replace the independently retained run identity', async () => isolated(async (parent) => {
  const result = await runSyntheticCraftEvidencePilot({temporaryParent: parent}, {
    transformHandoffBeforeSubmission(handoff) {
      handoff.runId = `run-${'f'.repeat(40)}`;
      return handoff;
    },
  });
  assert.equal(result.run.state, 'validation-rejected');
  assert.equal(result.run.decision, 'invalid');
}));

test('executable drift before evidence produces no successful result and cleans', async () => isolated(async (parent) => {
  await assert.rejects(
    runSyntheticCraftEvidencePilot({temporaryParent: parent}, {
      beforeEvidence: async (fixture) => writeFile(fixture.checkPath, '#!/bin/false\n'),
    }),
    (error) => error.code === 'evidence.repository-changed' || error.code === 'evidence.executable-changed',
  );
}));

test('timeout and output overflow are runner failures with cleanup', async () => {
  await isolated(async (parent) => {
    let interruptedState = null;
    await assert.rejects(runSyntheticCraftEvidencePilot({temporaryParent: parent, outcome: 'timeout', timeoutMilliseconds: 25}, {
      afterInterrupt(summary) { interruptedState = summary.state; },
    }), (error) => error.code === 'evidence.check-timeout');
    assert.equal(interruptedState, 'interrupted');
  });
  await isolated(async (parent) => {
    await assert.rejects(runSyntheticCraftEvidencePilot({temporaryParent: parent, outcome: 'overflow', maxOutputBytes: 64}), (error) => error.code === 'evidence.check-output-overflow');
  });
});
