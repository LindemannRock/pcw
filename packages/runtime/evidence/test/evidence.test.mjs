/** @copyright Copyright (c) 2026 LindemannRock */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFile, spawn} from 'node:child_process';
import {mkdir, readFile, realpath, rm, symlink, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

import {stableStringify} from '@proof-carrying-workflows/kernel';
import {
  EvidenceRunnerError,
  evidenceRecordsFromArtifact,
  runGitEvidence,
  verifyEvidenceRunArtifact,
} from '../src/index.mjs';
import {digestEvidencePlan, validateEvidencePlan} from '../src/contracts.mjs';
import {inspectExecutable} from '../src/inspection.mjs';
import {artifactDigest, artifactPreimage} from '../src/artifact.mjs';
import {validateAndNormalizePlan} from '../src/plan.mjs';
import {
  basePlan,
  createFixture,
  executableFor,
  makeExecutable,
  nodeCheck,
  processExists,
  processGroupExists,
  repositoryGuard,
  sha256File,
  waitForFile,
} from './support.mjs';

const execFileAsync = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));

async function withFixture(run) {
  const fixture = await createFixture();
  try {
    return await run(fixture);
  } finally {
    await fixture.cleanup();
  }
}

async function assertCode(promise, code) {
  await assert.rejects(
    promise,
    (error) => error instanceof EvidenceRunnerError && error.code === code,
  );
}

function resign(artifact) {
  artifact.integrity.digest = artifactDigest(artifactPreimage(artifact));
  return artifact;
}

test('produces a verifiable artifact for passing and ordinary failing checks and continues in order', async () => {
  await withFixture(async (fixture) => {
    const pass = await nodeCheck({
      id: 'z-pass',
      arguments: ['-e', "process.stdout.write('out'); process.stderr.write('err')"],
    });
    const fail = await nodeCheck({id: 'a-fail', arguments: ['-e', 'process.exit(7)']});
    const final = await nodeCheck({id: 'm-final'});
    const artifact = await runGitEvidence({
      repositoryPath: fixture.repositoryPath,
      baselineRevision: 'HEAD',
      plan: await basePlan(fixture, [pass, fail, final]),
    });

    assert.deepEqual(artifact.plan.checkIds, ['z-pass', 'a-fail', 'm-final']);
    assert.deepEqual(artifact.checks.map(({id, classification, exitCode}) => ({id, classification, exitCode})), [
      {id: 'z-pass', classification: 'pass', exitCode: 0},
      {id: 'a-fail', classification: 'fail', exitCode: 7},
      {id: 'm-final', classification: 'pass', exitCode: 0},
    ]);
    assert.deepEqual(artifact.evidenceRecords.map(({id}) => id), ['a-fail', 'm-final', 'z-pass']);
    assert.equal(artifact.checks[0].stdout.byteCount, 3);
    assert.equal(artifact.checks[0].stderr.byteCount, 3);
    assert.equal(verifyEvidenceRunArtifact(artifact).valid, true);
    assert.deepEqual(evidenceRecordsFromArtifact(artifact), artifact.evidenceRecords);
  });
});

test('rejects a baseline mismatch before launching a check', async () => {
  await withFixture(async (fixture) => {
    const sentinel = join(fixture.repositoryPath, 'runner-output/sentinel');
    const check = await nodeCheck({
      arguments: ['-e', `require('fs').mkdirSync('runner-output',{recursive:true});require('fs').writeFileSync(${JSON.stringify(sentinel)},'ran')`],
    });
    const plan = await basePlan(fixture, [check]);
    plan.baselineSnapshot = 'git-tree:sha1:0000000000000000000000000000000000000000';
    await assertCode(
      runGitEvidence({repositoryPath: fixture.repositoryPath, baselineRevision: 'HEAD', plan}),
      'evidence.baseline-mismatch',
    );
    await assert.rejects(readFile(sentinel));
  });
});

test('rejects included repository mutation and accepts ignored output', async () => {
  await withFixture(async (fixture) => {
    const mutate = await nodeCheck({
      arguments: ['-e', "require('fs').writeFileSync('src/value.txt','changed\\n')"],
    });
    await assertCode(
      runGitEvidence({
        repositoryPath: fixture.repositoryPath,
        baselineRevision: 'HEAD',
        plan: await basePlan(fixture, [mutate]),
      }),
      'evidence.repository-changed',
    );
  });

  await withFixture(async (fixture) => {
    const ignored = await nodeCheck({
      arguments: ['-e', "require('fs').writeFileSync('ignored.txt','changed ignored\\n')"],
    });
    const artifact = await runGitEvidence({
      repositoryPath: fixture.repositoryPath,
      baselineRevision: 'HEAD',
      plan: await basePlan(fixture, [ignored]),
    });
    assert.equal(artifact.checks[0].classification, 'pass');
    assert.equal(artifact.checks[0].beforeResultSnapshot, artifact.checks[0].afterResultSnapshot);
  });
});

test('classifies launch, digest, timeout, overflow, and child signal as runner failures with no artifact', async () => {
  const cases = [
    {
      code: 'evidence.check-timeout',
      check: () => nodeCheck({arguments: ['-e', 'setInterval(()=>{},1000)'], timeoutMilliseconds: 40}),
    },
    {
      code: 'evidence.check-output-overflow',
      check: () => nodeCheck({arguments: ['-e', "process.stdout.write('overflow')"], maxOutputBytes: 3}),
    },
    {
      code: 'evidence.check-signaled',
      check: () => nodeCheck({arguments: ['-e', "process.kill(process.pid,'SIGTERM')"]}),
    },
  ];
  for (const entry of cases) {
    await withFixture(async (fixture) => {
      await assertCode(
        runGitEvidence({
          repositoryPath: fixture.repositoryPath,
          baselineRevision: 'HEAD',
          plan: await basePlan(fixture, [await entry.check()]),
        }),
        entry.code,
      );
    });
  }

  await withFixture(async (fixture) => {
    const invalidExecutable = await makeExecutable(
      fixture.temporaryRoot,
      'bad-launch',
      '#!/definitely/not/a/real/interpreter\n',
    );
    const check = await nodeCheck({
      executable: {path: invalidExecutable, sha256: await sha256File(invalidExecutable)},
      arguments: [],
    });
    await assertCode(
      runGitEvidence({
        repositoryPath: fixture.repositoryPath,
        baselineRevision: 'HEAD',
        plan: await basePlan(fixture, [check]),
      }),
      'evidence.check-launch-failed',
    );
  });

  await withFixture(async (fixture) => {
    const check = await nodeCheck();
    check.executable.sha256 = `sha256:${'0'.repeat(64)}`;
    await assertCode(
      runGitEvidence({
        repositoryPath: fixture.repositoryPath,
        baselineRevision: 'HEAD',
        plan: await basePlan(fixture, [check]),
      }),
      'evidence.executable-changed',
    );
  });
});

test('detects an executable that changes during its own run', async () => {
  await withFixture(async (fixture) => {
    const executable = await makeExecutable(
      fixture.temporaryRoot,
      'self-changing-check',
      '#!/bin/sh\nprintf x >> "$0"\nexit 0\n',
    );
    const check = await nodeCheck({
      executable: {path: executable, sha256: await sha256File(executable)},
      arguments: [],
    });
    await assertCode(
      runGitEvidence({
        repositoryPath: fixture.repositoryPath,
        baselineRevision: 'HEAD',
        plan: await basePlan(fixture, [check]),
      }),
      'evidence.executable-changed',
    );
  });
});

test('closes stdin, passes metacharacters literally, and excludes inherited poison environment', async () => {
  await withFixture(async (fixture) => {
    const poison = {
      PCW_EVIDENCE_POISON: 'must-not-leak',
      HTTP_PROXY: 'http://private.invalid',
      GIT_DIR: '/private/git-dir',
      NODE_OPTIONS: '--definitely-invalid-if-inherited',
      DOCKER_HOST: 'tcp://private.invalid:2375',
    };
    const poisonBefore = Object.fromEntries(
      Object.keys(poison).map((key) => [key, process.env[key]]),
    );
    Object.assign(process.env, poison);
    try {
      const literal = ';$(touch runner-output/injected)';
      const source = [
        "const fs=require('fs')",
        "const input=fs.readFileSync(0,'utf8')",
        "const absent=['PCW_EVIDENCE_POISON','PATH','HTTP_PROXY','GIT_DIR','NODE_OPTIONS','DOCKER_HOST'].every(k=>process.env[k]===undefined)",
        "const ok=input==='' && process.argv[1]===`;$(touch runner-output/injected)` && absent && process.env.ONLY==='allowed'",
        'process.exit(ok?0:9)',
      ].join(';');
      const check = await nodeCheck({
        arguments: ['-e', source, literal],
        environment: {ONLY: 'allowed'},
      });
      const artifact = await runGitEvidence({
        repositoryPath: fixture.repositoryPath,
        baselineRevision: 'HEAD',
        plan: await basePlan(fixture, [check]),
      });
      assert.equal(artifact.checks[0].classification, 'pass');
      await assert.rejects(readFile(join(fixture.repositoryPath, 'runner-output/injected')));
      const serialized = stableStringify(artifact);
      assert.equal(serialized.includes('must-not-leak'), false);
      assert.equal(serialized.includes(literal), false);
      assert.equal(serialized.includes(process.execPath), false);
      assert.equal(serialized.includes(fixture.repositoryPath), false);
    } finally {
      for (const [key, value] of Object.entries(poisonBefore)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});

test('rejects unsafe working directories and executable symlinks', async () => {
  await withFixture(async (fixture) => {
    await assertCode(
      runGitEvidence({
        repositoryPath: join(fixture.repositoryPath, 'subdir'),
        baselineRevision: 'HEAD',
        plan: await basePlan(fixture, [await nodeCheck()]),
      }),
      'evidence.repository-invalid',
    );
  });

  await withFixture(async (fixture) => {
    await symlink('subdir', join(fixture.repositoryPath, 'linked'));
    const check = await nodeCheck({workingDirectory: 'linked'});
    await assertCode(
      runGitEvidence({
        repositoryPath: fixture.repositoryPath,
        baselineRevision: 'HEAD',
        plan: await basePlan(fixture, [check]),
      }),
      'evidence.working-directory-invalid',
    );
  });

  await withFixture(async (fixture) => {
    const target = (await executableFor()).path;
    const link = join(fixture.temporaryRoot, 'node-link');
    await symlink(target, link);
    const check = await nodeCheck({executable: {path: link, sha256: await sha256File(target)}});
    await assertCode(
      runGitEvidence({
        repositoryPath: fixture.repositoryPath,
        baselineRevision: 'HEAD',
        plan: await basePlan(fixture, [check]),
      }),
      'evidence.executable-invalid',
    );
  });
});

test('collapses adapter acquisition failures without launching checks or leaking repository details', async () => {
  await withFixture(async (fixture) => {
    const nonRepository = join(fixture.temporaryRoot, 'not-a-repository');
    await mkdir(join(nonRepository, '.git'), {recursive: true});
    const sentinel = join(fixture.temporaryRoot, 'capture-failure-sentinel');
    const check = await nodeCheck({
      arguments: ['-e', `require('fs').writeFileSync(${JSON.stringify(sentinel)},'ran')`],
    });
    await assertCode(
      runGitEvidence({
        repositoryPath: nonRepository,
        baselineRevision: 'HEAD',
        plan: await basePlan(fixture, [check]),
      }),
      'evidence.capture-failed',
    );
    await assert.rejects(readFile(sentinel));
  });
});

test('strictly rejects unknown fields, duplicate IDs, controls, and out-of-bound plan values', async () => {
  await withFixture(async (fixture) => {
    const base = await basePlan(fixture, [await nodeCheck()]);
    await assertCode(
      runGitEvidence({
        repositoryPath: fixture.repositoryPath,
        baselineRevision: 'HEAD',
        plan: base,
        unexpected: true,
      }),
      'evidence.input-invalid',
    );
    await assertCode(
      runGitEvidence({repositoryPath: fixture.repositoryPath, baselineRevision: 'bad\nref', plan: base}),
      'evidence.input-invalid',
    );
    const mutations = [
      (plan) => { plan.unknown = true; },
      (plan) => { plan.checks.push(structuredClone(plan.checks[0])); },
      (plan) => { plan.checks[0].arguments = ['bad\nargument']; },
      (plan) => { plan.checks[0].arguments = Array.from({length: 257}, () => 'x'); },
      (plan) => { plan.checks[0].environment = {'BAD-KEY': 'x'}; },
      (plan) => { plan.checks[0].environment = {OK: 'bad\u0000value'}; },
      (plan) => { plan.checks[0].timeoutMilliseconds = 0; },
      (plan) => { plan.checks[0].maxOutputBytes = 64 * 1024 * 1024 + 1; },
      (plan) => { plan.checks[0].workingDirectory = '../outside'; },
      (plan) => { plan.checks[0].executable.path = 'relative/node'; },
      (plan) => { plan.checks[0].executable.extra = true; },
    ];
    for (const mutate of mutations) {
      const plan = structuredClone(base);
      mutate(plan);
      assert.throws(
        () => validateAndNormalizePlan(plan),
        (error) => error instanceof EvidenceRunnerError && error.code === 'evidence.plan-invalid',
      );
    }
  });
});

test('is deterministic for the same plan and preserves meaningful check order', async () => {
  await withFixture(async (fixture) => {
    const firstCheck = await nodeCheck({id: 'first'});
    const secondCheck = await nodeCheck({id: 'second'});
    const plan = await basePlan(fixture, [firstCheck, secondCheck]);
    const first = await runGitEvidence({repositoryPath: fixture.repositoryPath, baselineRevision: 'HEAD', plan});
    const second = await runGitEvidence({repositoryPath: fixture.repositoryPath, baselineRevision: 'HEAD', plan});
    assert.equal(stableStringify(first), stableStringify(second));

    const reversedPlan = structuredClone(plan);
    reversedPlan.checks.reverse();
    const reversed = await runGitEvidence({
      repositoryPath: fixture.repositoryPath,
      baselineRevision: 'HEAD',
      plan: reversedPlan,
    });
    assert.deepEqual(reversed.plan.checkIds, ['second', 'first']);
    assert.notEqual(reversed.plan.fullPlanDigest, first.plan.fullPlanDigest);
  });
});

test('detects ordinary tampering and internally inconsistent self-resigned tampering', async () => {
  await withFixture(async (fixture) => {
    const artifact = await runGitEvidence({
      repositoryPath: fixture.repositoryPath,
      baselineRevision: 'HEAD',
      plan: await basePlan(fixture, [await nodeCheck()]),
    });
    const tampered = structuredClone(artifact);
    tampered.checks[0].stdout.byteCount += 1;
    assert.throws(
      () => verifyEvidenceRunArtifact(tampered),
      (error) => error.code === 'evidence.integrity-mismatch',
    );

    const selfResigned = structuredClone(artifact);
    selfResigned.evidenceRecords[0].result = 'fail';
    resign(selfResigned);
    assert.throws(() => verifyEvidenceRunArtifact(selfResigned), EvidenceRunnerError);
    assert.throws(() => evidenceRecordsFromArtifact(selfResigned), EvidenceRunnerError);
  });
});

test('strict verifier rejects self-resigned shape, order, ID, snapshot, classification, output, and cleanup inconsistencies', async () => {
  await withFixture(async (fixture) => {
    await writeFile(join(fixture.repositoryPath, 'src/value.txt'), 'candidate\n');
    const artifact = await runGitEvidence({
      repositoryPath: fixture.repositoryPath,
      baselineRevision: 'HEAD',
      plan: await basePlan(fixture, [await nodeCheck()]),
    });
    const mutations = [
      (value) => { value.unexpected = true; },
      (value) => { value.plan.checkIds.push(value.plan.checkIds[0]); },
      (value) => { value.checks[0].id = 'different-id'; },
      (value) => { value.checks[0].beforeResultSnapshot = value.candidate.repositoryState.baselineSnapshot; },
      (value) => { value.checks[0].classification = 'fail'; },
      (value) => { value.checks[0].stdout.byteCount = -1; },
      (value) => { value.checks[0].cleanupConfirmed = false; },
      (value) => { value.evidenceRecords[0].resultSnapshot = value.candidate.repositoryState.baselineSnapshot; },
    ];
    for (const mutate of mutations) {
      const value = structuredClone(artifact);
      mutate(value);
      resign(value);
      assert.throws(() => verifyEvidenceRunArtifact(value), EvidenceRunnerError);
    }
  });
});

test('offline verifier import graph excludes adapters, filesystem, child processes, and network modules', async () => {
  const pending = [join(HERE, '../src/verify.mjs')];
  const seen = new Set();
  while (pending.length > 0) {
    const file = await realpath(pending.pop());
    if (seen.has(file)) continue;
    seen.add(file);
    const source = await readFile(file, 'utf8');
    for (const match of source.matchAll(/from ['"]([^'"]+)['"]/gu)) {
      const specifier = match[1];
      assert.equal(/node:(fs|child_process|http|https|net|tls|dns)/u.test(specifier), false);
      assert.equal(specifier.includes('/adapters/'), false);
      if (specifier.startsWith('.')) pending.push(join(dirname(file), specifier));
    }
  }
});

test('does not mutate Git HEAD, index, or status for a non-mutating check', async () => {
  await withFixture(async (fixture) => {
    const before = await repositoryGuard(fixture.repositoryPath);
    await runGitEvidence({
      repositoryPath: fixture.repositoryPath,
      baselineRevision: 'HEAD',
      plan: await basePlan(fixture, [await nodeCheck()]),
    });
    const after = await repositoryGuard(fixture.repositoryPath);
    assert.deepEqual(after, before);
  });
});

test('terminates ordinary descendants after success, nonzero exit, timeout, and overflow', async () => {
  const cases = [
    {name: 'success', tail: 'process.exit(0)', expected: null},
    {name: 'failure', tail: 'process.exit(4)', expected: null},
    {name: 'signal', tail: "process.kill(process.pid,'SIGTERM')", expected: 'evidence.check-signaled'},
    {name: 'timeout', tail: 'setInterval(()=>{},1000)', expected: 'evidence.check-timeout'},
    {name: 'overflow', tail: "process.stdout.write('too much');setInterval(()=>{},1000)", expected: 'evidence.check-output-overflow', maxOutputBytes: 2},
  ];

  for (const entry of cases) {
    await withFixture(async (fixture) => {
      const pidFile = join(fixture.repositoryPath, `runner-output/${entry.name}.pid`);
      const script = [
        "const {spawn}=require('child_process')",
        "const fs=require('fs')",
        `fs.mkdirSync('runner-output',{recursive:true})`,
        `const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'})`,
        `fs.writeFileSync(${JSON.stringify(pidFile)},String(child.pid))`,
        entry.tail,
      ].join(';');
      // Allow normal Node startup and descendant creation. Only the deliberately
      // non-terminating case should exhaust the standard check budget.
      const check = await nodeCheck({
        arguments: ['-e', script],
        maxOutputBytes: entry.maxOutputBytes ?? 1024,
      });
      const run = runGitEvidence({
        repositoryPath: fixture.repositoryPath,
        baselineRevision: 'HEAD',
        plan: await basePlan(fixture, [check]),
      });
      if (entry.expected === null) {
        const artifact = await run;
        assert.equal(artifact.checks[0].classification, entry.name === 'success' ? 'pass' : 'fail');
      } else await assertCode(run, entry.expected);
      const pid = Number((await waitForFile(pidFile)).trim());
      assert.ok(Number.isSafeInteger(pid) && pid > 1);
      assert.equal(processExists(pid), false, `${entry.name} descendant survived`);
    });
  }
});

test('process interruption is a redacted runner failure and cleans the active descendant group', async () => {
  const fixture = await createFixture();
  const planFile = join(fixture.temporaryRoot, 'interrupt-plan.json');
  const pidFile = join(fixture.repositoryPath, 'runner-output/interrupted.pid');
  try {
    const source = [
      "const {spawn}=require('child_process')",
      "const fs=require('fs')",
      "fs.mkdirSync('runner-output',{recursive:true})",
      "const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'})",
      `fs.writeFileSync('runner-output/starting',String(child.pid))`,
      `fs.renameSync('runner-output/starting',${JSON.stringify(pidFile)})`,
      'setInterval(()=>{},1000)',
    ].join(';');
    const plan = await basePlan(fixture, [await nodeCheck({
      arguments: ['-e', source],
      timeoutMilliseconds: 5_000,
    })]);
    await writeFile(planFile, stableStringify(plan));

    const runner = spawn(process.execPath, [
      join(HERE, '../src/run-cli.mjs'),
      '--repository', fixture.repositoryPath,
      '--baseline', 'HEAD',
      '--plan', planFile,
    ], {env: {PATH: process.env.PATH}, stdio: ['ignore', 'pipe', 'pipe']});
    const stdout = [];
    const stderr = [];
    runner.stdout.on('data', (chunk) => stdout.push(chunk));
    runner.stderr.on('data', (chunk) => stderr.push(chunk));
    const closed = new Promise((resolve) => {
      runner.once('close', (code, signal) => resolve({code, signal}));
    });
    let pid, outcome;
    try {
      pid = Number((await waitForFile(pidFile, 5_000)).trim());
      assert.ok(Number.isSafeInteger(pid) && pid > 1);
      assert.equal(runner.kill('SIGTERM'), true);
    } finally {
      outcome = await closed;
    }
    assert.deepEqual(outcome, {code: 2, signal: null});
    assert.equal(Buffer.concat(stderr).length, 0);
    assert.equal(JSON.parse(Buffer.concat(stdout).toString('utf8')).error.code, 'evidence.interrupted');
    assert.equal(processExists(pid), false);
  } finally {
    await fixture.cleanup();
  }
});

test('repeated same and mixed interruption signals cannot bypass active process-group cleanup', async () => {
  for (const secondSignal of ['SIGTERM', 'SIGINT']) {
    const fixture = await createFixture();
    const planFile = join(fixture.temporaryRoot, `repeated-${secondSignal}.json`);
    const processFile = join(fixture.repositoryPath, `runner-output/repeated-${secondSignal}.json`);
    let processGroupId = null;
    try {
      // Publish both identities atomically only after both handlers are active.
      const descendantSource = [
        "const fs=require('fs')",
        "process.on('SIGTERM',()=>{})",
        "fs.writeFileSync('runner-output/starting',JSON.stringify({groupId:process.ppid,descendantPid:process.pid}))",
        `fs.renameSync('runner-output/starting',${JSON.stringify(processFile)})`,
        'setInterval(()=>{},1000)',
      ].join(';');
      const source = [
        "const {spawn}=require('child_process')",
        "const fs=require('fs')",
        "process.on('SIGTERM',()=>fs.writeFileSync('runner-output/terminating','ready'))",
        "fs.mkdirSync('runner-output',{recursive:true})",
        `const child=spawn(process.execPath,['-e',${JSON.stringify(descendantSource)}],{stdio:'ignore'})`,
        'setInterval(()=>{},1000)',
      ].join(';');
      const plan = await basePlan(fixture, [await nodeCheck({
        arguments: ['-e', source],
        timeoutMilliseconds: 5_000,
      })]);
      await writeFile(planFile, stableStringify(plan));

      const runner = spawn(process.execPath, [
        join(HERE, '../src/run-cli.mjs'),
        '--repository', fixture.repositoryPath,
        '--baseline', 'HEAD',
        '--plan', planFile,
      ], {env: {PATH: process.env.PATH}, stdio: ['ignore', 'pipe', 'pipe']});
      const stdout = [];
      const stderr = [];
      runner.stdout.on('data', (chunk) => stdout.push(chunk));
      runner.stderr.on('data', (chunk) => stderr.push(chunk));
      const closed = new Promise((resolve) => {
        runner.once('close', (code, signal) => resolve({code, signal}));
      });
      let ownedProcesses, outcome;
      try {
        ownedProcesses = JSON.parse(await waitForFile(processFile, 5_000));
        processGroupId = ownedProcesses.groupId;
        assert.equal(runner.kill('SIGTERM'), true);
        // Observe the first signal reaching the group before interrupting cleanup.
        await waitForFile(join(fixture.repositoryPath, 'runner-output/terminating'));
        assert.equal(runner.kill(secondSignal), true);
      } finally {
        outcome = await closed;
      }

      assert.deepEqual(outcome, {code: 2, signal: null});
      assert.equal(Buffer.concat(stderr).length, 0);
      const payload = JSON.parse(Buffer.concat(stdout).toString('utf8'));
      assert.equal(Buffer.concat(stdout).toString('utf8'), stableStringify(payload));
      assert.equal(payload.error.code, 'evidence.interrupted');
      assert.equal(Object.hasOwn(payload, 'checks'), false);
      assert.equal(processGroupExists(processGroupId), false);
      assert.equal(processExists(ownedProcesses.descendantPid), false);
    } finally {
      if (
        Number.isSafeInteger(processGroupId) &&
        processGroupId > 1 &&
        processGroupExists(processGroupId)
      ) {
        process.kill(-processGroupId, 'SIGKILL');
      }
      await fixture.cleanup();
    }
  }
});

test('removes process signal listeners after sequential checks and failed runs', async () => {
  const initialListeners = {
    SIGINT: process.listenerCount('SIGINT'),
    SIGTERM: process.listenerCount('SIGTERM'),
  };

  await withFixture(async (fixture) => {
    await runGitEvidence({
      repositoryPath: fixture.repositoryPath,
      baselineRevision: 'HEAD',
      plan: await basePlan(fixture, [
        await nodeCheck({id: 'first-check'}),
        await nodeCheck({id: 'second-check'}),
      ]),
    });
  });
  assert.deepEqual({
    SIGINT: process.listenerCount('SIGINT'),
    SIGTERM: process.listenerCount('SIGTERM'),
  }, initialListeners);

  await withFixture(async (fixture) => {
    await assertCode(
      runGitEvidence({
        repositoryPath: fixture.repositoryPath,
        baselineRevision: 'HEAD',
        plan: await basePlan(fixture, [await nodeCheck({
          arguments: ['-e', 'setInterval(()=>{},1000)'],
          timeoutMilliseconds: 40,
        })]),
      }),
      'evidence.check-timeout',
    );
  });
  assert.deepEqual({
    SIGINT: process.listenerCount('SIGINT'),
    SIGTERM: process.listenerCount('SIGTERM'),
  }, initialListeners);
});

test('installs interruption protection before launching the detached check', async () => {
  const source = await readFile(join(HERE, '../src/execution.mjs'), 'utf8');
  const sigintInstallation = source.indexOf("process.on('SIGINT', interrupted)");
  const sigtermInstallation = source.indexOf("process.on('SIGTERM', interrupted)");
  const detachedLaunch = source.indexOf('child = spawn(');
  const processGroupAssignment = source.indexOf('processGroupId = Number.isSafeInteger(child.pid)');
  const deferredCleanup = source.indexOf('if (requestedFailure !== null) startCleanup()');

  assert.ok(sigintInstallation >= 0 && sigintInstallation < detachedLaunch);
  assert.ok(sigtermInstallation >= 0 && sigtermInstallation < detachedLaunch);
  assert.ok(processGroupAssignment > detachedLaunch);
  assert.ok(deferredCleanup > processGroupAssignment);
});

test('run and verify CLIs are JSON-only, private-data redacted, and verification works after repository removal', async () => {
  const fixture = await createFixture();
  const planFile = join(fixture.temporaryRoot, 'plan.json');
  const artifactFile = join(fixture.temporaryRoot, 'artifact.json');
  try {
    const secretArgument = 'PRIVATE-ARGUMENT-MUST-NOT-APPEAR';
    const plan = await basePlan(fixture, [await nodeCheck({
      arguments: ['-e', "process.stdout.write('PRIVATE-OUTPUT-MUST-NOT-APPEAR');process.exit(process.argv[1]==='PRIVATE-ARGUMENT-MUST-NOT-APPEAR'?0:3)", secretArgument],
      environment: {PRIVATE_ENVIRONMENT_VALUE: 'PRIVATE-ENV-MUST-NOT-APPEAR'},
    })]);
    await writeFile(planFile, stableStringify(plan));
    const runResult = await execFileAsync(process.execPath, [
      join(HERE, '../src/run-cli.mjs'),
      '--repository', fixture.repositoryPath,
      '--baseline', 'HEAD',
      '--plan', planFile,
    ], {encoding: 'utf8', env: {PATH: process.env.PATH}});
    assert.equal(runResult.stderr, '');
    const artifact = JSON.parse(runResult.stdout);
    assert.equal(runResult.stdout, stableStringify(artifact));
    assert.equal(runResult.stdout.includes(fixture.repositoryPath), false);
    assert.equal(runResult.stdout.includes(secretArgument), false);
    assert.equal(runResult.stdout.includes('PRIVATE-ENV-MUST-NOT-APPEAR'), false);
    assert.equal(runResult.stdout.includes('PRIVATE-OUTPUT-MUST-NOT-APPEAR'), false);

    const failingPlan = await basePlan(fixture, [await nodeCheck({arguments: ['-e', 'process.exit(6)']})]);
    await writeFile(planFile, stableStringify(failingPlan));
    const failingCli = await execFileAsync(process.execPath, [
      join(HERE, '../src/run-cli.mjs'),
      '--repository', fixture.repositoryPath,
      '--baseline', 'HEAD',
      '--plan', planFile,
    ], {encoding: 'utf8', env: {PATH: process.env.PATH}});
    assert.equal(JSON.parse(failingCli.stdout).checks[0].classification, 'fail');

    await writeFile(artifactFile, runResult.stdout);
    await rm(fixture.repositoryPath, {recursive: true});

    const verifyResult = await execFileAsync(process.execPath, [
      join(HERE, '../src/verify-cli.mjs'), '--artifact', artifactFile,
    ], {encoding: 'utf8', env: {}});
    assert.equal(verifyResult.stderr, '');
    assert.equal(JSON.parse(verifyResult.stdout).valid, true);
  } finally {
    await fixture.cleanup();
  }
});

test('runner CLI failures use exit 2 and redact supplied local paths', async () => {
  const secretPath = '/private/secret/plan-that-does-not-exist.json';
  await assert.rejects(
    execFileAsync(process.execPath, [
      join(HERE, '../src/run-cli.mjs'),
      '--repository', '/private/secret/repository',
      '--baseline', 'secret-ref',
      '--plan', secretPath,
    ], {encoding: 'utf8', env: {PATH: process.env.PATH}}),
    (error) => {
      assert.equal(error.code, 2);
      assert.equal(error.stderr, '');
      assert.equal(error.stdout.includes(secretPath), false);
      assert.equal(error.stdout.includes('/private/secret/repository'), false);
      assert.equal(JSON.parse(error.stdout).error.code, 'evidence.read-failed');
      return true;
    },
  );
});

test('pure plan contracts and read-only executable inspection share the runner digest', async () => {
  await withFixture(async (fixture) => {
    const check = await nodeCheck();
    const inspected = await inspectExecutable(check.executable.path);
    assert.deepEqual(inspected, check.executable);
    const plan = await basePlan(fixture, [check]);
    assert.deepEqual(validateEvidencePlan(plan), plan);
    assert.match(digestEvidencePlan(plan), /^sha256:[0-9a-f]{64}$/u);
    assert.throws(() => digestEvidencePlan({...plan, checks: []}), (error) => error.code === 'evidence.plan-invalid');
  });
});
