#!/usr/bin/env node
import {runPcwCli} from './cli-api.mjs';

process.exitCode = await runPcwCli(process.argv.slice(2), process);
