#!/usr/bin/env node
import {runOptInDockerPilot} from './pilot.mjs';

const result = await runOptInDockerPilot();
process.stdout.write(`${JSON.stringify(result)}\n`);
process.exitCode = result.status === 'completed' ? 0 : 2;
