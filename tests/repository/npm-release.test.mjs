/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

test('manual npm preflight binds a clean tag to the downloaded and rebuilt archive', () => {
  const root = mkdtempSync(join(tmpdir(), 'pcw-tag-'));
  const cwd = join(root, 'checkout');
  const assets = join(root, 'assets');
  const env = {...process.env, GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:'/dev/null',
    npm_config_cache:join(root,'cache'), npm_config_offline:'true'};
  for (const key of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR','GIT_CONFIG_COUNT']) delete env[key];
  const run = (cmd,...args) => execFileSync(cmd,args,{cwd,env,encoding:'utf8',stdio:'pipe'});
  const git = (...args) => run('git', ...args);
  try {
    mkdirSync(cwd);
    mkdirSync(assets);
    // Limit the fixture to workspace manifests and actual build inputs.
    const workspace = JSON.parse(readFileSync('package.json'));
    for (const file of [...workspace.workspaces.map(dir => dir + '/package.json'),
      'LICENSE', 'scripts/release/linux-release.mjs', 'scripts/release/check-release.mjs', 'scripts/release/check-npm-release.mjs',
      'packages/core/kernel', 'packages/runtime/git-adapter', 'packages/runtime/orchestrator', 'packages/runtime/suite-store', 'packages/product/cli']) {
      cpSync(file, join(cwd,file), {recursive:true, filter: path => !/^(?:node_modules|test|\..*)$/.test(path.split('/').at(-1))});
    }
    const version = '1.2.3';
    const tag = 'v' + version;
    const put = (name, bytes) => writeFileSync(join(cwd,name), bytes);
    for (const name of ['package.json','package-lock.json']) {
      const pkg = JSON.parse(readFileSync(name));
      pkg.version = version;
      if (pkg.packages) pkg.packages[''].version = version;
      put(name, JSON.stringify(pkg));
    }
    put('.release-please-manifest.json',JSON.stringify({'.':version}));
    put('CHANGELOG.md','## 1.2.3 (2026-12-22)\n');
    put('.gitignore','node_modules/\n*.key\n.internal/\n*.pem\n');
    run('npm','ci','--ignore-scripts','--offline');
    git('init','-q');
    git('add','.');
    git('-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm','fixture');
    git('tag',tag);
    const native = run(process.execPath,'scripts/release/check-release.mjs',tag,assets);
    const rejectDocs = (file, change, reason) => {
      const original = readFileSync(join(cwd, file), 'utf8');
      try {
        put(file, change(original));
        assert.throws(() => run(process.execPath, 'scripts/release/check-release.mjs', tag), reason);
      } finally {
        put(file, original);
      }
    };
    rejectDocs('packages/product/cli/README.md', text => text + '\n[Missing](missing.md)\n',
      /Broken package link in README.md: missing.md/);
    rejectDocs('packages/product/cli/README.md', text => text + '\n[Missing](installation-contract.md#missing)\n',
      /Broken package link in README.md: installation-contract.md#missing/);
    rejectDocs('packages/product/cli/command-reference.md', text => text + '\n[Missing](README.md#unknown-task)\n',
      /Broken package link in command-reference.md: README.md#unknown-task/);
    rejectDocs('packages/product/cli/scripts/distribution-files.json',
      text => JSON.stringify([...JSON.parse(text), 'packages/core/kernel/README.md'].sort()),
      /Contributor README in distribution/);
    for (const path of ['specifications/audit/fixture.key', 'packages/product/cli/src/local.pem',
      'packages/runtime/git-adapter/src/.internal/private.mjs', 'packages/runtime/orchestrator/examples/.internal/notes.md']) {
      mkdirSync(join(cwd, path, '..'), {recursive:true});
      put(path, 'private-marker');
    }
    assert.equal(git('status','--porcelain'), '');
    assert.equal(run(process.execPath,'scripts/release/check-release.mjs',tag), native);
    // Act has no Docker socket. Run the cross-platform replay explicitly on a Docker host.
    const replay = process.env.PCW_LINUX_RELEASE_TEST === '1';
    if (replay) mkdirSync(join(root,'linux'));
    const downloads = replay ? join(root,'linux') : assets;
    const digest = (replay
      ? run(process.execPath,'scripts/release/linux-release.mjs',tag,join(root,'linux'))
      : native).split(' ')[0];
    const check = (ref=tag,sha=digest) => run(process.execPath,'scripts/release/check-npm-release.mjs',ref,downloads,sha);
    if (replay) assert.match(check(), /Verified @lindemannrock\/pcw@1.2.3/);
    assert.throws(() => check('v0.20.0'));
    assert.throws(() => check(tag,'0'.repeat(64)), /checksums disagree/);
    put('extra','untracked');
    assert.throws(() => check(), /clean checkout/);
    rmSync(join(cwd,'extra'));
    writeFileSync(join(downloads,'lindemannrock-pcw-1.2.3.tgz'),'corrupted');
    assert.throws(() => check(), /Archive checksum mismatch/);
    put('CHANGELOG.md','## [1.3.0-rc.1] (2026-12-23)\n\n## 1.2.3 (2026-12-22)\n');
    git('add','CHANGELOG.md');
    git('-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm','new heading');
    git('tag','-f',tag);
    assert.throws(() => check(), /Latest changelog heading must match/);
  } finally { rmSync(root,{recursive:true,force:true}); }
});
