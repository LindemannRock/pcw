#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */
import {runPcwCli} from './cli-api.mjs';

process.exitCode = await runPcwCli(process.argv.slice(2), process);
