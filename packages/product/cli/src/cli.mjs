#!/usr/bin/env node
import {runPcwCli} from '@proof-carrying-workflows/orchestrator/cli-api';

process.exitCode = await runPcwCli(process.argv.slice(2), process);
