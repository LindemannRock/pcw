/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';

import {evaluateReleaseVersionCurrentness} from '@proof-carrying-workflows/release-version-resolution';
import {captureGitWorktreeTransition} from '@proof-carrying-workflows/git-adapter';

import {captureGitWorktreeTransitionForTest} from '../../../git-adapter/src/worktree.mjs';
import {resolveReleasePleaseVersion, resolveReleasePleaseVersionForTest} from '../src/resolution.mjs';

const exec = promisify(execFile);
const sha = (value) => `sha256:${createHash('sha256').update(String(value)).digest('hex')}`;
const selection = {format: 'proof-carrying-workflows.release-version-strategy-selection', version: '1', id: 'release', strategyId: 'release-please', adapter: {id: 'release-please', version: '1'}, component: '.'};

async function git(root, args) { return (await exec('git', ['-C', root, ...args], {encoding: 'utf8'})).stdout.trim(); }
async function commit(root, message, content) {
  await writeFile(join(root, 'src', 'Plugin.php'), content);
  await git(root, ['add', '.']);
  await git(root, ['commit', '--quiet', '-m', message]);
  return git(root, ['rev-parse', 'HEAD']);
}
async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), 'pcw-release-version.'));
  try {
    await mkdir(join(root, 'src'));
    await git(root, ['init', '--quiet']);
    await git(root, ['config', 'user.email', 'test@example.invalid']);
    await git(root, ['config', 'user.name', 'PCW Test']);
    await writeFile(join(root, 'release-please-config.json'), JSON.stringify({'release-type': 'php', 'bump-minor-pre-major': false}));
    await writeFile(join(root, '.release-please-manifest.json'), JSON.stringify({'.': '5.15.0'}));
    const boundary = await commit(root, 'chore: release 5.15.0', '<?php\nfinal class Plugin {}\n');
    await run({root, boundary});
  } finally { await rm(root, {recursive: true, force: true}); }
}
function options(root, boundary, officialProjector, releaseAs = null, selectors = [{type: 'glob', pattern: 'src/**'}]) {
  return {repositoryPath: root, selection, officialTool: {name: 'release-please', version: '17.1.2', executableDigest: sha('t')}, releaseBoundaryRevision: boundary, configPath: 'release-please-config.json', manifestPath: '.release-please-manifest.json', releaseAs, relevantWorkingTreeSelectors: selectors, versionPolicyDigest: sha('p'), officialProjector};
}
function officialResult(input, version, releaseType, {authority = 'projected', breaking = []} = {}) {
  return {
    format: 'proof-carrying-workflows.release-please-tool-result', version: '1',
    tool: {name: 'release-please', version: '17.1.2', executableDigest: sha('t')},
    inputDigest: input.inputDigest,
    result: {
      authority, version, releaseType,
      commitClassifications: input.commits.map(({id}) => ({commitId: id, releaseType})),
      breakingChangeInputs: breaking,
      generatedCandidateEvidence: authority === 'authoritative' ? {version, candidateSnapshot: 'generated:candidate', digest: sha('g')} : null,
    },
    evidenceDigest: sha('e'),
  };
}

test('official fix-only projection from 5.15.0 is preserved as 5.15.1', () => fixture(async ({root, boundary}) => {
  await commit(root, 'fix: correct parsing', '<?php\nfinal class Plugin { public function parse() {} }\n');
  const result = await resolveReleasePleaseVersion(options(root, boundary, (input) => {
    assert.match(input.commits[0].message, /^fix:/u);
    return officialResult(input, '5.15.1', 'patch');
  }));
  assert.deepEqual({status: result.status, authority: result.authority, version: result.resolvedVersion}, {status: 'resolved', authority: 'projected', version: '5.15.1'});
  assert.equal(JSON.stringify(result).includes('correct parsing'), false);
}));

test('official feature classification and configured behavior are bound', () => fixture(async ({root, boundary}) => {
  await commit(root, 'feat: public parser API', '<?php\nfinal class Plugin { public function parse() {} }\n');
  const result = await resolveReleasePleaseVersion(options(root, boundary, (input) => {
    assert.match(input.commits[0].message, /^feat:/u);
    assert.equal(input.versioningBehaviorDigest.startsWith('sha256:'), true);
    return officialResult(input, '5.16.0', 'minor');
  }));
  assert.equal(result.resolvedVersion, '5.16.0');
}));

test('Release-As is exact and authoritative generated evidence remains distinct', () => fixture(async ({root, boundary}) => {
  await commit(root, 'fix: compatible repair', '<?php\nfinal class Plugin { public function parse() {} }\n');
  const result = await resolveReleasePleaseVersion(options(root, boundary, (input) => officialResult(input, '5.16.0', 'minor', {authority: 'authoritative'}), '5.16.0'));
  assert.equal(result.resolvedVersion, '5.16.0');
  assert.equal(result.authority, 'authoritative');
  assert.equal(result.evidence.kind, 'generated-release-candidate');
}));

test('configured breaking-change result is honored without a local approximation', () => fixture(async ({root, boundary}) => {
  await writeFile(join(root, 'release-please-config.json'), JSON.stringify({'release-type': 'php', 'bump-minor-pre-major': true}));
  await git(root, ['add', 'release-please-config.json']);
  await git(root, ['commit', '--quiet', '-m', 'chore: configure breaking behavior']);
  const breaking = await commit(root, 'feat!: change public contract', '<?php\nfinal class Plugin { public function changed() {} }\n');
  const result = await resolveReleasePleaseVersion(options(root, boundary, (input) => officialResult(input, '6.0.0', 'major', {breaking: [breaking]})));
  assert.equal(result.resolvedVersion, '6.0.0');
}));

test('complete local range includes committed commits not present on a remote ref', () => fixture(async ({root, boundary}) => {
  await git(root, ['update-ref', 'refs/remotes/origin/main', boundary]);
  const local = await commit(root, 'fix: local only', '<?php\nfinal class Plugin { public function local() {} }\n');
  const result = await resolveReleasePleaseVersion(options(root, boundary, (input) => {
    assert.deepEqual(input.commits.map(({id}) => id), [local]);
    return officialResult(input, '5.15.1', 'patch');
  }));
  assert.equal(result.candidate.commitRange.count, 1);
}));

test('relevant uncommitted changes HOLD before official projection', () => fixture(async ({root, boundary}) => {
  await commit(root, 'fix: committed repair', '<?php\nfinal class Plugin { public function first() {} }\n');
  await writeFile(join(root, 'src', 'Plugin.php'), '<?php\nfinal class Plugin { public function unclassified() {} }\n');
  let called = false;
  const result = await resolveReleasePleaseVersion(options(root, boundary, () => { called = true; }));
  assert.equal(called, false);
  assert.equal(result.status, 'hold');
  assert.deepEqual(result.holdReasons, ['relevant-uncommitted-changes']);
}));

test('configuration, manifest, commit range, override, and generated result are explicit invalidation dependencies', () => fixture(async ({root, boundary}) => {
  await commit(root, 'fix: candidate', '<?php\nfinal class Plugin { public function candidate() {} }\n');
  const result = await resolveReleasePleaseVersion(options(root, boundary, (input) => officialResult(input, '5.15.1', 'patch')));
  const kinds = result.dependencies.map(({kind}) => kind);
  for (const kind of ['candidate', 'candidate-head', 'candidate-tree', 'candidate-working-state', 'commit-range', 'current-released-version', 'release-boundary', 'git-working-tree-observation', 'release-configuration', 'release-manifest', 'released-version-source', 'release-mechanism-tool', 'component-mapping', 'release-override', 'relevant-working-tree-selector-policy', 'version-policy', 'official-tool-input', 'official-tool-result', 'authoritative-generated-result', 'release-please-behavior', 'strategy-selection']) assert.ok(kinds.includes(kind));
  const changed = result.dependencies.map((item) => ({...item}));
  changed.find(({kind}) => kind === 'official-tool-input').digest = sha('x');
  assert.deepEqual(evaluateReleaseVersionCurrentness(result, changed).changedDependencies, ['official-tool-input']);
  await writeFile(join(root, 'release-please-config.json'), JSON.stringify({'release-type': 'php', 'bump-minor-pre-major': true}));
  await git(root, ['add', 'release-please-config.json']);
  await git(root, ['commit', '--quiet', '-m', 'chore: change release configuration']);
  const configured = await resolveReleasePleaseVersion(options(root, boundary, (input) => officialResult(input, '5.15.1', 'patch')));
  const configInvalidation = evaluateReleaseVersionCurrentness(result, configured.dependencies).changedDependencies;
  assert.ok(configInvalidation.includes('release-configuration'));
  assert.ok(configInvalidation.includes('commit-range'));
  await writeFile(join(root, '.release-please-manifest.json'), JSON.stringify({'.': '9.9.9'}));
  await git(root, ['add', '.release-please-manifest.json']);
  await git(root, ['commit', '--quiet', '-m', 'chore: change candidate manifest']);
  const manifested = await resolveReleasePleaseVersion(options(root, boundary, (input) => officialResult(input, '5.15.1', 'patch')));
  assert.equal(manifested.candidate.currentVersion, '5.15.0');
  assert.ok(evaluateReleaseVersionCurrentness(configured, manifested.dependencies).changedDependencies.includes('release-manifest'));
}));

test('the official tool identity is pinned by version and executable digest', () => fixture(async ({root, boundary}) => {
  await commit(root, 'fix: candidate', '<?php\nfinal class Plugin { public function candidate() {} }\n');
  await assert.rejects(resolveReleasePleaseVersion(options(root, boundary, (input) => {
    const result = officialResult(input, '5.15.1', 'patch');
    result.tool.version = '18.0.0';
    return result;
  })), {code: 'tool-result.tool-mismatch'});
}));

test('skip-worktree cannot conceal a relevant modification from release inspection', () => fixture(async ({root, boundary}) => {
  await commit(root, 'fix: candidate', '<?php\nfinal class Plugin { public function candidate() {} }\n');
  await git(root, ['update-index', '--skip-worktree', 'src/Plugin.php']);
  await writeFile(join(root, 'src', 'Plugin.php'), `<?php\n// private ${root}\nfinal class Plugin {}\n`);
  let called = false;
  await assert.rejects(resolveReleasePleaseVersion(options(root, boundary, () => { called = true; })), (error) => {
    assert.equal(error.code, 'repository.working-tree-observation-failed');
    assert.equal(error.message.includes(root), false);
    assert.equal(error.message.includes('private'), false);
    return true;
  });
  assert.equal(called, false);
}));

test('assume-unchanged cannot conceal a relevant modification from release inspection', () => fixture(async ({root, boundary}) => {
  await commit(root, 'fix: candidate', '<?php\nfinal class Plugin { public function candidate() {} }\n');
  await git(root, ['update-index', '--assume-unchanged', 'src/Plugin.php']);
  await writeFile(join(root, 'src', 'Plugin.php'), '<?php\nfinal class Plugin { public function hidden() {} }\n');
  let called = false;
  await assert.rejects(resolveReleasePleaseVersion(options(root, boundary, () => { called = true; })), {code: 'repository.working-tree-observation-failed'});
  assert.equal(called, false);
}));

test('unmerged index state fails closed before release projection', () => fixture(async ({root, boundary}) => {
  const main = await git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  await git(root, ['checkout', '--quiet', '-b', 'conflicting-side']);
  await commit(root, 'fix: side', '<?php\nfinal class Plugin { public function side() {} }\n');
  await git(root, ['checkout', '--quiet', main]);
  await commit(root, 'fix: main', '<?php\nfinal class Plugin { public function main() {} }\n');
  await assert.rejects(exec('git', ['-C', root, 'merge', '--no-edit', 'conflicting-side']));
  let called = false;
  await assert.rejects(resolveReleasePleaseVersion(options(root, boundary, () => { called = true; })), {code: 'repository.working-tree-observation-failed'});
  assert.equal(called, false);
}));

test('mutation between hardened working-tree scans fails closed', () => fixture(async ({root, boundary}) => {
  await commit(root, 'fix: candidate', '<?php\nfinal class Plugin { public function candidate() {} }\n');
  let called = false;
  await assert.rejects(resolveReleasePleaseVersionForTest(
    options(root, boundary, () => { called = true; }),
    (captureOptions) => captureGitWorktreeTransitionForTest(captureOptions, {
      betweenScans: () => writeFile(join(root, 'src', 'Plugin.php'), '<?php\nfinal class Plugin { public function raced() {} }\n'),
    }),
  ), {code: 'repository.working-tree-observation-failed'});
  assert.equal(called, false);
}));

test('Git observation HEAD and tree substitution rejects before projection', () => fixture(async ({root, boundary}) => {
  const firstHead = await commit(root, 'fix: first candidate', '<?php\nfinal class Plugin { public function first() {} }\n');
  const retainedObservation = await captureGitWorktreeTransition({repositoryPath: root, baselineRevision: firstHead});
  await commit(root, 'fix: second candidate', '<?php\nfinal class Plugin { public function second() {} }\n');
  let called = false;
  await assert.rejects(resolveReleasePleaseVersionForTest(
    options(root, boundary, () => { called = true; }),
    async () => retainedObservation,
  ), {code: 'repository.working-tree-observation-mismatch'});
  assert.equal(called, false);
}));

test('release inspection preserves HEAD, index flags, staging state, and file bytes', () => fixture(async ({root, boundary}) => {
  await commit(root, 'fix: candidate', '<?php\nfinal class Plugin { public function candidate() {} }\n');
  await writeFile(join(root, 'src', 'Plugin.php'), '<?php\nfinal class Plugin { public function staged() {} }\n');
  await git(root, ['add', 'src/Plugin.php']);
  await writeFile(join(root, 'src', 'Plugin.php'), '<?php\nfinal class Plugin { public function finalBytes() {} }\n');
  await writeFile(join(root, 'src', 'Untracked.php'), '<?php\nfinal class Untracked {}\n');
  const before = {
    head: await git(root, ['rev-parse', 'HEAD']),
    index: await readFile(join(root, '.git', 'index')),
    flags: await git(root, ['ls-files', '-v']),
    staged: await git(root, ['diff', '--cached', '--binary']),
    tracked: await readFile(join(root, 'src', 'Plugin.php')),
    untracked: await readFile(join(root, 'src', 'Untracked.php')),
  };
  let called = false;
  const result = await resolveReleasePleaseVersion(options(root, boundary, () => { called = true; }));
  assert.equal(result.status, 'hold');
  assert.equal(called, false);
  assert.equal(await git(root, ['rev-parse', 'HEAD']), before.head);
  assert.deepEqual(await readFile(join(root, '.git', 'index')), before.index);
  assert.equal(await git(root, ['ls-files', '-v']), before.flags);
  assert.equal(await git(root, ['diff', '--cached', '--binary']), before.staged);
  assert.deepEqual(await readFile(join(root, 'src', 'Plugin.php')), before.tracked);
  assert.deepEqual(await readFile(join(root, 'src', 'Untracked.php')), before.untracked);
}));

test('narrowing selectors cannot reuse an official result that covered a dirty source path', () => fixture(async ({root, boundary}) => {
  await commit(root, 'fix: candidate', '<?php\nfinal class Plugin { public function candidate() {} }\n');
  let retainedToolResult;
  await resolveReleasePleaseVersion(options(root, boundary, (input) => {
    retainedToolResult = officialResult(input, '5.15.1', 'patch');
    return retainedToolResult;
  }));
  await writeFile(join(root, 'src', 'Plugin.php'), '<?php\nfinal class Plugin { public function dirty() {} }\n');
  await assert.rejects(resolveReleasePleaseVersion(options(root, boundary, () => retainedToolResult, null, [{type: 'glob', pattern: 'docs/**'}])), {code: 'tool-result.input-mismatch'});
}));

test('selector changes invalidate retained resolutions', () => fixture(async ({root, boundary}) => {
  await commit(root, 'fix: candidate', '<?php\nfinal class Plugin { public function candidate() {} }\n');
  const broad = await resolveReleasePleaseVersion(options(root, boundary, (input) => officialResult(input, '5.15.1', 'patch')));
  const narrow = await resolveReleasePleaseVersion(options(root, boundary, (input) => officialResult(input, '5.15.1', 'patch'), null, [{type: 'glob', pattern: 'src/public/**'}]));
  const changed = evaluateReleaseVersionCurrentness(broad, narrow.dependencies).changedDependencies;
  assert.ok(changed.includes('relevant-working-tree-selector-policy'));
  assert.ok(changed.includes('official-tool-input'));
}));

test('invalid selector shapes reject before clean-worktree projection', () => fixture(async ({root, boundary}) => {
  await commit(root, 'fix: candidate', '<?php\nfinal class Plugin { public function candidate() {} }\n');
  const invalid = [
    [{type: 'regex', pattern: 'src/.*'}],
    [{type: 'glob', pattern: 'src/[a-z].php'}],
    [{type: 'glob', pattern: 'src/**.php'}],
    [{type: 'literal', pattern: 'src/*.php'}],
    [{type: 'glob', pattern: 'src/**', extra: true}],
    [{type: 'glob', pattern: 'src/**'}, {type: 'glob', pattern: 'src/**'}],
    [{type: 'literal', pattern: 'C:/private/source.php'}],
  ];
  for (const selectors of invalid) await assert.rejects(resolveReleasePleaseVersion(options(root, boundary, () => { throw new Error('must not run'); }, null, selectors)), (error) => error.code.startsWith('selector-policy.'));
}));

test('selector order is canonical because selector policy is set-like', () => fixture(async ({root, boundary}) => {
  await commit(root, 'fix: candidate', '<?php\nfinal class Plugin { public function candidate() {} }\n');
  const selectors = [{type: 'literal', pattern: 'composer.json'}, {type: 'glob', pattern: 'src/**'}];
  let firstInput;
  let secondInput;
  await resolveReleasePleaseVersion(options(root, boundary, (input) => { firstInput = input; return officialResult(input, '5.15.1', 'patch'); }, null, selectors));
  await resolveReleasePleaseVersion(options(root, boundary, (input) => { secondInput = input; return officialResult(input, '5.15.1', 'patch'); }, null, [...selectors].reverse()));
  assert.equal(firstInput.relevantWorkingTreeSelectorDigest, secondInput.relevantWorkingTreeSelectorDigest);
  assert.equal(firstInput.inputDigest, secondInput.inputDigest);
  assert.deepEqual(firstInput.relevantWorkingTreeSelectors, secondInput.relevantWorkingTreeSelectors);
}));

test('portable resolution records contain no absolute repository path', () => fixture(async ({root, boundary}) => {
  await commit(root, 'fix: candidate', '<?php\nfinal class Plugin { public function candidate() {} }\n');
  const result = await resolveReleasePleaseVersion(options(root, boundary, (input) => officialResult(input, '5.15.1', 'patch')));
  assert.equal(JSON.stringify(result).includes(root), false);
}));

test('stable errors do not expose repository paths or commit messages', () => fixture(async ({root, boundary}) => {
  await commit(root, 'fix: private customer name', '<?php\nfinal class Plugin { public function privateFix() {} }\n');
  await assert.rejects(resolveReleasePleaseVersion(options(root, boundary, () => { throw new Error(`secret ${root}`); })), (error) => {
    assert.equal(error.code, 'official-tool.failed');
    assert.equal(error.message.includes(root), false);
    assert.equal(error.message.includes('private customer'), false);
    return true;
  });
}));
