/** @copyright Copyright (c) 2026 LindemannRock */
import {resolve} from 'node:path';
import {stableStringify} from '@proof-carrying-workflows/kernel';
import {inspectCheckout} from '@proof-carrying-workflows/suite-store/tracking';
import {inspectSetup, InstallationError} from './installation.mjs';

function remedy(code) {
  if (code === 'installation.partial') return 'Recover the missing record from a trusted backup. Do not replace the surviving file.';
  if (code === 'installation.identity-mismatch') return 'Check the intended package version and saved installation digest before updating.';
  if (code === 'installation.package-conflict') return 'Resolve the legacy CLI conflict before continuing.';
  if (code.startsWith('installation.package-')) return 'Run from the project with the pinned local PCW installation.';
  if (code.startsWith('installation.archive')) return 'Check the original archive or npm cache against the lockfile.';
  return 'Check the local package, lockfile and .pcw records. Do not overwrite unverified records.';
}

export async function setupState() {
  try {
    return await inspectSetup('.');
  } catch (error) {
    const code = error instanceof InstallationError ? error.code : 'installation.failed';
    return {status: 'blocked', code, advice: remedy(code)};
  }
}

export function installationLine(setup) {
  if (setup.status === 'blocked') return 'Setup blocked: ' + setup.code;
  return 'PCW ' + setup.packageVersion + '  ·  ' + (setup.status === 'valid'
    ? 'Installation verified  ·  ' + setup.profileId : 'Installed, not initialized');
}

export async function projectReport(target) {
  const installation = await setupState();
  let checkout;
  try {
    const snapshot = await inspectCheckout(resolve(target));
    checkout = {...snapshot, status: snapshot.changeCount ? 'dirty' : 'clean'};
  } catch {
    checkout = {status: 'unavailable'};
  }
  const nextAction = installation.advice ?? (installation.status !== 'valid'
    ? 'Run npx pcw init in an interactive terminal to set up this project.'
    : checkout.status === 'unavailable' ? 'Use --target DIR to select a readable Git root with a commit.'
    : checkout.status === 'dirty' ? 'Review uncommitted changes before recording an observation.'
    : 'Use npx pcw continue for a saved handoff or npx pcw status --help to check recorded claims.');
  return {kind: 'project', installation, checkout, claims: 'unchecked', nextAction};
}

export async function runProjectCli([command, ...args], io) {
  const json = args.includes('--json');
  const options = args.filter(arg => arg !== '--json');
  if (args.length !== options.length + Number(json) ||
      (options.length && (options.length !== 2 || options[0] !== '--target' || !options[1] || options[1].startsWith('--') ||
        args[args.indexOf('--target') + 1] !== options[1]))) {
    if (json) io.stdout.write(stableStringify({ok: false, error: {code: 'project.usage'}}));
    else io.stderr.write('Usage: pcw ' + command + ' [--target DIR] [--json]\n');
    return 2;
  }
  const result = await projectReport(options[1] ?? '.');
  const {installation, checkout, nextAction} = result;
  const lines = [installationLine(installation), checkout.status === 'unavailable'
    ? 'Git: unavailable here (a separate client directory is fine).'
    : 'Git: ' + checkout.status + '  ·  ' + checkout.changeCount + ' changed paths'];
  if (command === 'doctor') {
    lines.push('Node: ' + process.version);
    if (installation.status !== 'blocked') lines.push('Pinned package, lockfile and distribution: verified');
    if (installation.status === 'valid') lines.push('Installation digest: ' + installation.installationDigest);
    if (checkout.snapshot) lines.push('Snapshot: ' + checkout.snapshot);
  }
  lines.push('Claims: unchecked. This is not a review verdict.', 'Next: ' + nextAction);
  io.stdout.write(json ? stableStringify({ok: true, result}) : lines.join('\n') + '\n');
  return installation.status === 'blocked' ? 2 :
    installation.status !== 'valid' || checkout.status === 'unavailable' ? 1 : 0;
}
