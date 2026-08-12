import assert from 'node:assert/strict';
import {readFile, stat} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const AUDIT_ROOT = fileURLToPath(new URL('../', import.meta.url));

async function readJson(relativePath) {
  return JSON.parse(await readFile(path.join(AUDIT_ROOT, relativePath), 'utf8'));
}

function headings(markdown) {
  return new Set(markdown.split('\n').flatMap((line) => {
    const match = /^##\s+(.+)$/u.exec(line);
    return match === null ? [] : [match[1]];
  }));
}

test('audit contract exposes stable modes, operations, roles, dispositions, and kernel boundary', async () => {
  const contract = await readJson('contract.json');
  assert.deepEqual(Object.keys(contract), [
    'format',
    'version',
    'requestTypes',
    'modes',
    'roles',
    'operations',
    'records',
    'findingAdmissionOutcomes',
    'admittedFindingDispositions',
    'kernelMapping',
    'outerWorkflowSemantics',
  ]);
  assert.equal(contract.format, 'proof-carrying-workflows.audit-contract');
  assert.equal(contract.version, '1');
  assert.deepEqual(contract.requestTypes, ['complete', 'targeted', 'change-triggered']);
  assert.deepEqual(contract.modes, ['quick', 'standard', 'full']);
  assert.deepEqual(contract.roles, ['owner', 'main-audit', 'fix-session', 'main-audit-revalidator']);
  assert.deepEqual(contract.operations.map(({id}) => id), [
    'start', 'continue', 'owner-review', 'fix', 'revalidate', 'commit-checkpoint', 'close',
  ]);
  assert.deepEqual(contract.findingAdmissionOutcomes, ['pass', 'fail', 'unresolved', 'maintenance-observation']);
  assert.deepEqual(contract.admittedFindingDispositions, [
    'todo', 'approved-for-fix', 'fix-reported', 'done', 'deferred', 'accepted',
  ]);
  assert.deepEqual(contract.kernelMapping, {
    transition: 'owner-approved-bounded-fix-result',
    acceptMeans: 'eligible-for-main-audit-revalidation',
    authorityBaselineMustMatch: true,
    establishesFindingDone: false,
    establishesAreaClosure: false,
    establishesAuditClosure: false,
    establishesReleaseApproval: false,
    authenticatesOwnerOrActor: false,
  });
  assert.deepEqual(contract.outerWorkflowSemantics, [
    'request-type',
    'quick-standard-full-mode',
    'finding-admission',
    'severity',
    'owner-decision',
    'area-and-seam-closure',
  ]);
});

test('audit operation routes and lifecycle templates resolve to package-owned files', async () => {
  const contract = await readJson('contract.json');
  for (const operation of contract.operations) {
    assert.equal((await stat(path.join(AUDIT_ROOT, operation.prompt))).isFile(), true, operation.id);
    assert.ok(contract.roles.includes(operation.role), operation.id);
  }

  assert.deepEqual(contract.records.map(({lifecycle}) => lifecycle), ['pre-release', 'post-release']);
  for (const record of contract.records) {
    const templatePath = path.join(AUDIT_ROOT, record.template);
    assert.equal((await stat(templatePath)).isFile(), true, record.lifecycle);
    const actualHeadings = headings(await readFile(templatePath, 'utf8'));
    for (const required of record.requiredHeadings) {
      assert.equal(actualHeadings.has(required), true, `${record.lifecycle} template missing heading: ${required}`);
    }
  }
});
