#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */
import {runOptInDockerPilot} from './pilot.mjs';

const result = await runOptInDockerPilot();
process.stdout.write(`${JSON.stringify(result)}\n`);
process.exitCode = result.status === 'completed' ? 0 : 2;
