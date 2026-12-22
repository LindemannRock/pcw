/** @copyright Copyright (c) 2026 LindemannRock */
import {stableStringify} from '@proof-carrying-workflows/kernel';

import {initializeInstallation, InstallationError, updateInstallation, validateInstallation} from './installation.mjs';

const COMMANDS = new Map([
  ['installation init', ['project', 'profile']],
  ['installation update', ['project', 'expected']],
  ['installation validate', ['project']],
]);

function parse(argv) {
  if (argv.length < 2) throw new InstallationError('installation.command');
  const command = `${argv[0]} ${argv[1]}`;
  const required = COMMANDS.get(command);
  if (required === undefined) throw new InstallationError('installation.command');
  const flags = {};
  for (let index = 2; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--json') {
      if (flags.json === true) throw new InstallationError('installation.flag-duplicate');
      flags.json = true;
      continue;
    }
    if (!/^--[a-z][a-z-]*$/u.test(token)) throw new InstallationError('installation.flag');
    const name = token.slice(2);
    if (!required.includes(name)) throw new InstallationError('installation.flag-unknown');
    if (Object.hasOwn(flags, name)) throw new InstallationError('installation.flag-duplicate');
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new InstallationError('installation.flag-value');
    flags[name] = value;
    index += 1;
  }
  for (const name of required) if (!Object.hasOwn(flags, name)) throw new InstallationError('installation.flag-required');
  return {command, flags};
}

function human(value) {
  return `PCW installation: ${value.status}\nPackage: ${value.packageName}@${value.packageVersion}\nProfile: ${value.profileId}\nInstallation digest: ${value.installationDigest}\n`;
}

export async function runInstallationCli(argv, io) {
  let json = argv.includes('--json');
  try {
    const {command, flags} = parse(argv);
    json = flags.json === true;
    const result = command === 'installation init'
      ? await initializeInstallation({projectPath: flags.project, profileId: flags.profile})
      : command === 'installation update'
        ? await updateInstallation({projectPath: flags.project, expectedInstallationDigest: flags.expected})
        : await validateInstallation({projectPath: flags.project});
    io.stdout.write(json ? stableStringify({ok: true, result}) : human(result));
    return 0;
  } catch (error) {
    const safe = error instanceof InstallationError ? error : new InstallationError('installation.failed');
    if (json) io.stdout.write(stableStringify({error: {code: safe.code}, ok: false}));
    else io.stderr.write(`pcw: ${safe.code}\n`);
    return safe.exitCode;
  }
}
