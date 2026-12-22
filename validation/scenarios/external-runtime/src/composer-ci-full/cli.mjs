/** @copyright Copyright (c) 2026 LindemannRock */
import {runComposerCiFullPilot} from './pilot.mjs';

const result = await runComposerCiFullPilot();
process.stdout.write(`${JSON.stringify(result)}\n`);
process.exitCode = result.status === 'completed' ? 0 : 1;
