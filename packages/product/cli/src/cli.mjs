#!/usr/bin/env node
/** @copyright Copyright (c) 2026 LindemannRock */
import {runPcwCli} from '@proof-carrying-workflows/orchestrator/cli-api';
import {runInstallationCli} from './installation-cli.mjs';

const argv = process.argv.slice(2);
process.exitCode = argv[0] === 'installation' ? await runInstallationCli(argv, process) : await runPcwCli(argv, process);
