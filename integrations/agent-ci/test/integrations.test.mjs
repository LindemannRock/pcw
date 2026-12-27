/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {access, readFile} from 'node:fs/promises';
import {dirname, relative, resolve, sep} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const execFileAsync = promisify(execFile);
const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKILL_PATH = resolve(PACKAGE_ROOT, 'skill/proof-carrying-workflows/SKILL.md');
const METADATA_PATH = resolve(PACKAGE_ROOT, 'skill/proof-carrying-workflows/agents/openai.yaml');
const README_PATH = resolve(PACKAGE_ROOT, 'README.md');
const CI_PATH = resolve(PACKAGE_ROOT, 'ci/github-actions/verify-existing-run.yml');

async function source(path) {
  return readFile(path, 'utf8');
}

test('portable skill has minimal triggering metadata and required safety boundaries', async () => {
  const skill = await source(SKILL_PATH);
  const frontmatter = skill.match(/^---\n([\s\S]*?)\n---\n/u)?.[1];
  assert.ok(frontmatter);
  assert.deepEqual(
    frontmatter.split('\n').map((line) => line.split(':', 1)[0]),
    ['name', 'description'],
  );
  assert.match(frontmatter, /^name: proof-carrying-workflows$/mu);
  assert.match(frontmatter, /show or verify an existing PCW run/u);

  for (const required of [
    'read-only inspection',
    'Never issue, infer, expand, or reinterpret authority',
    'Never manufacture a profile, authority envelope, implementer result, validation report, or validator artifact',
    'Ask only for the exact inputs of the selected PCW command',
    'Keep the store outside the target with no path overlap',
    'Preserve implementer and validator separation',
    'Actor identifiers are declarations, not authenticated identities',
    'Do not equate `validated`',
    'PCW does not inspect the report or prove that its claims or evidence are true',
    'Do not execute inert domain-profile check recipes',
    'assessment-only orchestration smoke',
    'Invalid invocation or contract input',
    'Transition conflict',
    'Verification failure',
    'Domain work incomplete',
  ]) assert.ok(skill.includes(required), `missing skill boundary: ${required}`);

  assert.doesNotMatch(skill, /(?:\/Users\/|plugins\/_docs|AGENTS\.md|CLAUDE\.md|Craft|DDEV)/u);
});

test('generated Codex metadata contains only the deterministic interface', async () => {
  const metadata = await source(METADATA_PATH);
  assert.equal(metadata, [
    'interface:',
    '  display_name: "Proof-Carrying Workflows"',
    '  short_description: "Resume PCW work and check prior reviews"',
    '  default_prompt: "Use $proof-carrying-workflows to tell me what still holds and what needs my decision. Do not change anything."',
    '',
  ].join('\n'));
  const shortDescription = metadata.match(/short_description: "([^"]+)"/u)?.[1];
  assert.ok(shortDescription.length >= 25 && shortDescription.length <= 64);
  assert.doesNotMatch(metadata, /(?:icon_|brand_color|dependencies:|policy:)/u);
});

test('consumer documentation maps one canonical skill without editing repository policy', async () => {
  const readme = await source(README_PATH);
  assert.match(readme, /\.agents\/skills\/proof-carrying-workflows\//u);
  assert.match(readme, /\.claude\/skills\/proof-carrying-workflows\//u);
  assert.match(readme, /No `AGENTS\.md` or `CLAUDE\.md` change is required/u);
  assert.match(readme, /adopter-owned repository policy/u);
  assert.match(readme, /do not change authority, proof meaning/u);
  assert.doesNotMatch(readme, /(?:\/Users\/|plugins\/_docs|\.internal\/|Lindemann)/u);
});

test('CI template verifies one explicit run offline and cannot advance it', async () => {
  const workflow = await source(CI_PATH);
  assert.match(workflow, /permissions:\n  contents: read/u);
  assert.match(workflow, /timeout-minutes: 5/u);
  assert.match(workflow, /PCW_STORE_PATH: \$\{\{ inputs\.store_path \}\}/u);
  assert.match(workflow, /PCW_RUN_ID: \$\{\{ inputs\.pcw_run_id \}\}/u);
  assert.match(workflow, /pcw run verify --store "\$\{PCW_STORE_PATH\}" --run "\$\{PCW_RUN_ID\}" --json/u);
  assert.match(workflow, /verification_status=0/u);
  assert.match(workflow, /if \[\[ -s "\$\{temporary_summary\}" \]\]/u);
  assert.match(workflow, /exit "\$\{verification_status\}"/u);
  assert.match(workflow, /uses: actions\/upload-artifact@v4/u);
  assert.match(workflow, /name: pcw-verification/u);
  assert.match(workflow, /path: \$\{\{ runner\.temp \}\}\/pcw-verification\.json/u);
  assert.match(workflow, /if-no-files-found: ignore/u);
  assert.match(workflow, /retention-days: 7/u);
  assert.doesNotMatch(workflow, /pcw run (?:start|begin|submit|validate|interrupt)/u);
  assert.doesNotMatch(workflow, /(?:npm install|npx|curl|wget|api[_-]?key|openai|anthropic)/iu);
});

test('published Markdown links remain relative and package-private content stays private', async () => {
  const readme = await source(README_PATH);
  for (const match of readme.matchAll(/\[[^\]]*\]\(([^)]+)\)/gu)) {
    const link = match[1];
    assert.doesNotMatch(link, /^(?:[a-z]+:|\/)/iu);
    const target = resolve(dirname(README_PATH), decodeURIComponent(link.split('#', 1)[0]));
    const packageRelative = relative(PACKAGE_ROOT, target);
    assert.ok(packageRelative !== '..' && !packageRelative.startsWith(`..${sep}`));
    await access(target);
  }
  const combined = `${readme}\n${await source(SKILL_PATH)}`;
  assert.doesNotMatch(combined, /(?:\/Users\/|plugins\/_docs|\.internal\/|LindemannRock|Craft plugin)/u);
});

test('dry-run package contains only the declared integration assets', async () => {
  const {stdout} = await execFileAsync('npm', ['pack', '--dry-run', '--json'], {
    cwd: PACKAGE_ROOT,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
    timeout: 30_000,
  });
  const [packed] = JSON.parse(stdout);
  assert.deepEqual(packed.files.map(({path}) => path).sort(), [
    'README.md',
    'ci/github-actions/verify-existing-run.yml',
    'package.json',
    'skill/proof-carrying-workflows/SKILL.md',
    'skill/proof-carrying-workflows/agents/openai.yaml',
  ]);
});
