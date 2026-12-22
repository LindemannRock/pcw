/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync, readFileSync, realpathSync} from 'node:fs';
import {join, resolve} from 'node:path';

import {linuxRelease} from './linux-release.mjs';

// Read-only preflight: no credentials, registry writes or release dispatch.
const git = (...args) => execFileSync('git', args, {encoding: 'utf8'}).trim();
const [tag, assets, digest] = process.argv.slice(2);
assert.equal(process.argv.length, 5, 'Expected tag, downloaded assets directory and GitHub asset SHA-256');
const {version} = JSON.parse(readFileSync('package.json'));
assert.match(version, /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/);
assert.equal(tag, 'v' + version);
const [major, minor, patch] = version.split('.').map(Number);
assert.ok(major > 0 || minor > 20 || (minor === 20 && patch > 0), 'Use a release after v0.20.0');
assert.match(digest, /^[a-f0-9]{64}$/);
const heading = readFileSync('CHANGELOG.md', 'utf8').match(/^ {0,3}##[ \t]+(.+)$/m)?.[1].trim();
const first = heading?.split(/\s/)[0];
assert.ok(first === version || first === '[' + version + ']' ||
  (first?.startsWith('[' + version + '](') && first.endsWith(')')), 'Latest changelog heading must match');
const commit = git('rev-parse', 'refs/tags/' + tag + '^{commit}');
function checkTree() {
  assert.equal(git('rev-parse', 'HEAD'), commit, 'Checkout must match release tag');
  assert.equal(git('status', '--porcelain', '--untracked-files=all'), '', 'Use a clean checkout');
}
checkTree();
const directory = realpathSync(resolve(assets));
function asset(name) {
  const path = join(directory, name);
  assert.ok(lstatSync(path).isFile(), 'Expected regular asset file');
  return readFileSync(path);
}
const filename = 'lindemannrock-pcw-' + version + '.tgz';
const expected = digest + '  ' + filename + '\n';
assert.equal(asset('SHA256SUMS').toString(), expected, 'Release checksums disagree');
assert.equal(createHash('sha256').update(asset(filename)).digest('hex'), digest, 'Archive checksum mismatch');
const rebuilt = linuxRelease(tag, commit).checksum;
assert.equal(rebuilt, expected, 'Tagged build differs from downloaded release');
checkTree();
console.log('Verified @lindemannrock/pcw@' + version + ': ' + join(directory, filename));
console.log('SHA-256: ' + digest + '. No publication performed.');
