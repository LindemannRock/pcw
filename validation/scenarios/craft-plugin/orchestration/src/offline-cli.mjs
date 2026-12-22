#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {verifyStoredAssessmentRunOffline} from './offline.mjs';

try {
  if (process.argv.length !== 4) throw new Error('invocation');
  process.stdout.write(stableStringify(await verifyStoredAssessmentRunOffline({storePath: process.argv[2], runId: process.argv[3]})));
} catch {
  process.stdout.write(stableStringify({error: 'craft-assessment.offline-invalid'}));
  process.exitCode = 2;
}
