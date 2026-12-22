/** @copyright Copyright (c) 2026 LindemannRock */
import {createHash} from 'node:crypto';

import {canonicalize, stableStringify} from '@proof-carrying-workflows/kernel';
import {createSentinel} from '@proof-carrying-workflows/external-runtime';
import {ExternalRuntimeError} from '@proof-carrying-workflows/external-runtime';

function sha(value) {
  return `sha256:${createHash('sha256').update(value).digest('hex')}`;
}

function digest(value) {
  return sha(Buffer.from(stableStringify(canonicalize(value)), 'utf8'));
}

function v1Artifact(authority, externalChecks) {
  const resultSnapshot = authority.candidate.resultSnapshot;
  const checks = externalChecks.map((check) => ({
    id: check.id,
    checkDigest: digest({fakeCommand: check.id}),
    classification: check.exitCode === 0 ? 'pass' : 'fail',
    exitCode: check.exitCode,
    stdout: {byteCount: check.stdoutBytes.length, digest: sha(check.stdoutBytes)},
    stderr: {byteCount: check.stderrBytes.length, digest: sha(check.stderrBytes)},
    beforeResultSnapshot: resultSnapshot,
    afterResultSnapshot: resultSnapshot,
    executableDigest: digest({hostLaunchRecordOnly: check.id}),
    cleanupConfirmed: true,
  }));
  const preimage = canonicalize({
    version: '1',
    format: 'proof-carrying-workflows.git-evidence-run',
    plan: {
      version: '1', id: authority.id, authorizationId: `authorization:${authority.id}`,
      baselineSnapshot: authority.candidate.baselineSnapshot,
      checkIds: checks.map(({id}) => id),
      fullPlanDigest: digest({syntheticV1Plan: authority.id}),
    },
    candidate: {repositoryState: {version: '1', ...authority.candidate}},
    evidenceRecords: checks.map((check) => ({id: check.id, result: check.classification, resultSnapshot})).sort((a, b) => a.id.localeCompare(b.id, 'en')),
    checks,
  });
  return canonicalize({...preimage, integrity: {
    algorithm: 'sha256',
    digest: digest(preimage),
    preimageFormat: 'proof-carrying-workflows.git-evidence-run-content',
  }});
}

export class FakeEngineAdapter {
  constructor(options = {}) {
    this.options = options;
    this.resources = new Map();
    this.calls = [];
  }

  seed(resource) { this.resources.set(resource.id, {...resource}); }

  async inventory({ownershipLabel}) {
    return [...this.resources.values()].filter((resource) => resource.ownershipLabel === ownershipLabel).map((resource) => ({...resource}));
  }

  async create(resource) {
    this.calls.push(`create:${resource.kind}`);
    this.resources.set(resource.id, {...resource});
    if (this.options.createFailure === resource.kind) throw new ExternalRuntimeError('external-runtime.engine-lost');
    return {...resource};
  }

  async execute({authority, resources}) {
    this.calls.push('execute');
    const modes = {
      launch: 'external-runtime.launch-failed', runtime: 'external-runtime.runtime-failed',
      timeout: 'external-runtime.timeout', overflow: 'external-runtime.output-overflow',
      oom: 'external-runtime.oom', signal: 'external-runtime.signal', loss: 'external-runtime.engine-lost',
    };
    if (modes[this.options.mode]) throw new ExternalRuntimeError(modes[this.options.mode]);
    if (this.options.unjournaled === true) {
      const extra = {id: `${authority.challenge}:scratch:detached`, kind: 'scratch', ownershipLabel: resources[0].ownershipLabel};
      this.resources.set(extra.id, extra);
    }
    if (this.options.detached === true) this.resources.delete(resources[0].id);
    const exitCode = this.options.mode === 'fail' ? 7 : 0;
    const checks = authority.orderedChecks.map((check) => {
      let sentinel = createSentinel(check, authority.challenge, exitCode);
      if (this.options.sentinel === 'replay') sentinel = {...sentinel, challenge: 'different-challenge-000000'};
      if (this.options.sentinel === 'command') sentinel = {...sentinel, commandDefinitionDigest: digest({wrong: true})};
      if (this.options.sentinel === 'exit') sentinel = {...sentinel, exitCode: exitCode === 0 ? 1 : 0};
      if (this.options.sentinel === 'missing') sentinel = null;
      return {id: check.id, exitCode, stdoutBytes: Buffer.from(exitCode === 0 ? 'ok\n' : 'failed\n'), stderrBytes: Buffer.alloc(0), sentinel};
    });
    let runtime = authority.runtime;
    if (this.options.runtimeDrift !== undefined) {
      runtime = typeof this.options.runtimeDrift === 'function'
        ? this.options.runtimeDrift(runtime)
        : structuredClone(runtime);
      if (typeof this.options.runtimeDrift !== 'function') {
        const [section, field, value] = this.options.runtimeDrift;
        runtime[section][field] = value;
      }
    }
    const candidate = this.options.candidateDrift === true
      ? {...authority.candidate, resultSnapshot: 'snapshot:drift'}
      : authority.candidate;
    return {candidate, runtime, checks, evidenceArtifact: v1Artifact(authority, checks)};
  }

  async stop(resource) {
    this.calls.push(`stop:${resource.kind}`);
    return this.options.forceKill !== true;
  }

  async kill(resource) { this.calls.push(`kill:${resource.kind}`); }
  async wait(resource) { this.calls.push(`wait:${resource.kind}`); }

  async remove(resource) {
    this.calls.push(`remove:${resource.kind}`);
    if (this.options.partialCleanup === resource.kind) throw new Error('fake removal failure');
    if (this.options.leaveCleanup === resource.kind) return;
    this.resources.delete(resource.id);
  }
}
