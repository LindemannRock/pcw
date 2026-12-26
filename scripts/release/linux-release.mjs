/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

// Same immutable platform and compressor for hosted release and local preflight.
const image = 'node@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f';
export function linuxRelease(tag, commit) {
  assert.match(tag, /^v\d+\.\d+\.\d+$/);
  assert.match(commit, /^[0-9a-f]{40}$/);
  const maxBuffer = 128 * 1024 * 1024;
  const input = execFileSync('git', ['archive', '--format=tar', commit], {maxBuffer});
  const filename = 'lindemannrock-pcw-' + tag.slice(1) + '.tgz';
  const archive = execFileSync('docker', [
    'run', '--rm', '--platform', 'linux/amd64', '--network', 'none', '--init', '-i',
    '--user', 'node', '--workdir', '/tmp', image, 'sh', '-ec',
    `mkdir source assets
     tar -xf - -C source
     cd source
     npm ci --ignore-scripts --offline >&2
     node scripts/release/check-release.mjs "$1" ../assets >&2
     cd ../assets
     sha256sum --check SHA256SUMS >&2
     cat "$2"`, 'pcw-build', tag, filename,
  ], {input, maxBuffer, timeout: 300000});
  const digest = createHash('sha256').update(archive).digest('hex');
  return {archive, filename, checksum: digest + '  ' + filename + '\n'};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [tag, output] = process.argv.slice(2);
  assert.ok(output && /^v\d+\.\d+\.\d+$/.test(tag));
  const git = ref => execFileSync('git', ['rev-parse', ref], {encoding:'utf8'}).trim();
  const commit = git('refs/tags/' + tag + '^{commit}');
  assert.equal(git('HEAD'), commit);
  const {archive, filename, checksum} = linuxRelease(tag, commit);
  writeFileSync(join(output, filename), archive, {flag:'wx'});
  writeFileSync(join(output, 'SHA256SUMS'), checksum, {flag:'wx'});
  process.stdout.write(checksum);
}
