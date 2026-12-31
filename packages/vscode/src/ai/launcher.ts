/**
 * Putting the `sandbox` command somewhere that stays the same.
 *
 * The extension's own folder has its version in the name, so instructions naming it would break
 * with every update. It runs on VS Code's copy of Node, so nothing else has to be installed.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { windowsDir } from './mailbox';

const binDir = (home: string): string => path.join(home, 'bin');
const scriptFile = (home: string): string => path.join(binDir(home), 'sandbox.js');

export function launcherFile(home: string, platform = process.platform): string {
  return path.join(binDir(home), platform === 'win32' ? 'sandbox.cmd' : 'sandbox');
}

export function isInstalled(home: string): boolean {
  return fs.existsSync(scriptFile(home));
}

/** Exported for its test, which has to cover both systems on either. */
export function launcherText(
  program: string,
  platform = process.platform,
  profile = os.homedir(),
): string {
  if (platform !== 'win32') {
    const quoted = `'${program.replace(/'/g, `'\\''`)}'`;
    return `#!/bin/sh\nunset NODE_OPTIONS\nELECTRON_RUN_AS_NODE=1 exec ${quoted} "$(dirname "$0")/sandbox.js" "$@"\n`;
  }
  // Batch files are read in an old character set, so a user name with an accent in it would come
  // out wrong. The variable holds the same path and is plain text.
  const inProfile = program.toLowerCase().startsWith(`${profile.toLowerCase()}\\`);
  const rest = (inProfile ? program.slice(profile.length) : program).replace(/%/g, '%%');
  return [
    '@echo off',
    'setlocal',
    'set ELECTRON_RUN_AS_NODE=1',
    'set NODE_OPTIONS=',
    `"${inProfile ? '%USERPROFILE%' : ''}${rest}" "%~dp0sandbox.js" %*`,
    '',
  ].join('\r\n');
}

function writeIfDifferent(file: string, text: string): void {
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) {
    fs.writeFileSync(file, text);
  }
}

/** The version `esbuild.js` puts on the first line. Zero for a file without one. */
function versionOf(script: string): number[] {
  const stamp = /^\/\* sfcc-sandbox-switcher (\d+)\.(\d+)\.(\d+)/.exec(script);
  return stamp === null ? [0, 0, 0] : stamp.slice(1).map(Number);
}

function isNewer(a: number[], b: number[]): boolean {
  const at = a.findIndex((part, index) => part !== b[index]);
  return at !== -1 && (a[at] as number) > (b[at] as number);
}

/**
 * @param script the built command, which ships beside the extension.
 * @returns false when a newer one is already there. VS Code, Cursor and the like share one home
 *   folder, and whichever starts last must not take the others back to an older command.
 */
export function installLauncher(home: string, script: string): boolean {
  const wanted = fs.readFileSync(script, 'utf8');
  if (
    isInstalled(home) &&
    fs.existsSync(launcherFile(home)) &&
    isNewer(versionOf(fs.readFileSync(scriptFile(home), 'utf8')), versionOf(wanted))
  ) {
    return false;
  }
  fs.mkdirSync(binDir(home), { recursive: true });
  writeIfDifferent(launcherFile(home), launcherText(process.execPath));
  fs.chmodSync(launcherFile(home), 0o755);
  // Last, because its presence is what says the command is ready.
  writeIfDifferent(scriptFile(home), wanted);
  return true;
}

export function removeIfEmpty(dir: string): void {
  try {
    fs.rmdirSync(dir);
  } catch {
    // Still in use, or never made.
  }
}

export function removeLauncher(home: string): void {
  // By name, in case somebody keeps something of their own in here.
  for (const file of [scriptFile(home), launcherFile(home)]) {
    fs.rmSync(file, { force: true });
  }
  removeIfEmpty(binDir(home));
  // Open windows see that the command is gone and clear away their own part, the last one this.
  removeIfEmpty(windowsDir(home));
}
