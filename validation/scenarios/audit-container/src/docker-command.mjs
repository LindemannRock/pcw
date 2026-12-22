/** @copyright Copyright (c) 2026 LindemannRock */
import path from 'node:path';

import {DEFAULT_IMAGE, VALIDATED_PLATFORM} from './constants.mjs';

const IMAGE_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._/:@+-]{0,255}$/u;
const IMAGE_ID = /^sha256:[0-9a-f]{64}$/u;

export function selectedImage(environment = process.env) {
  const value = environment.PCW_AUDIT_SMOKE_IMAGE ?? DEFAULT_IMAGE;
  if (!IMAGE_REFERENCE.test(value) || value.startsWith('-')) {
    throw new Error('invalid image selection');
  }
  return value;
}

export function requireImageId(value) {
  if (!IMAGE_ID.test(value)) throw new Error('invalid image identity');
  return value;
}

export function buildDockerRunArguments({imageId, workflowsRoot}) {
  requireImageId(imageId);
  if (!path.isAbsolute(workflowsRoot) || workflowsRoot.includes(',')) {
    throw new Error('invalid workflows root');
  }

  return [
    'run',
    '--rm',
    '--platform',
    VALIDATED_PLATFORM,
    '--network',
    'none',
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--pids-limit',
    '64',
    '--memory',
    '256m',
    '--cpus',
    '1',
    '--user',
    '65534:65534',
    '--workdir',
    '/workspace',
    '--tmpfs',
    '/tmp:rw,noexec,nosuid,nodev,size=16m,mode=1777',
    '--tmpfs',
    '/workspace:rw,noexec,nosuid,nodev,size=64m,mode=0700,uid=65534,gid=65534',
    '--env',
    'HOME=/tmp/home',
    '--env',
    'LANG=C.UTF-8',
    '--env',
    'LC_ALL=C.UTF-8',
    '--env',
    'TZ=UTC',
    '--label',
    'pcw.audit-smoke=1',
    '--mount',
    `type=bind,source=${workflowsRoot},target=/opt/workflows,readonly`,
    imageId,
    'node',
    '/opt/workflows/validation/scenarios/audit-container/src/container-main.mjs',
  ];
}
