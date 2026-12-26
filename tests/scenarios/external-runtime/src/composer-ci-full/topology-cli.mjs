/** @copyright Copyright (c) 2026 LindemannRock */
import {runComposerCiFullTopologyPilot} from './topology.mjs';

const result = await runComposerCiFullTopologyPilot();
process.stdout.write(`${JSON.stringify(result)}\n`);
process.exitCode = result.status === 'completed' ? 0 : 1;
