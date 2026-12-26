/** @copyright Copyright (c) 2026 LindemannRock */
import {runComposerCiPilot} from './pilot.mjs';

const result = await runComposerCiPilot();
process.stdout.write(`${JSON.stringify(result)}\n`);
process.exitCode = result.status === 'completed' ? 0 : 1;
