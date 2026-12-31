/**
 * How the `sandbox` command and a VS Code window talk to each other.
 *
 * AI tools run commands in a terminal, and nothing outside VS Code can run an extension's
 * commands. So each window keeps a folder where it writes down what it is using, and where a
 * request to switch can be left. The switch itself always happens in the window, because that
 * is where the passwords and the question about protected sandboxes are.
 *
 * Shared by both sides, so nothing here may import `vscode` or the core package.
 *
 * Nothing written here is secret, and no password or username may ever be added.
 */

import * as fs from 'fs';
import * as path from 'path';

/**
 * Raised whenever the meaning of anything below changes.
 *
 * The command and each open window can come from different versions of the extension. Only
 * `protocol` and `folders` are certain to be there in every version.
 */
export const PROTOCOL = 1;

export interface NamedSandbox {
  /** What to type to switch to it. */
  id: string;
  label?: string;
  protected: boolean;
}

/** What a window last showed in its status bar. */
export interface WindowState {
  protocol: number;
  /** Folders this window answers for. */
  folders: string[];
  /** Set when there is nothing to switch, such as a `dw.json` that cannot be read. */
  problem?: string;
  /** The connection file, as its real path. */
  file?: string;
  project?: string;
  hostname?: string;
  codeVersion?: string;
  current?: NamedSandbox;
  /** Set when Prophet and Salesforce's tools would use different sandboxes. */
  disagreement?: string;
  sandboxes: NamedSandbox[];
}

export interface SwitchRequest {
  protocol: number;
  name: string;
  /** Where the command was run, to be sure it is about this window's project. */
  cwd: string;
  /** The waiting command. Once it is gone, nobody wants the switch any more. */
  pid: number;
}

export interface SwitchAnswer {
  ok: boolean;
  message: string;
}

export const DIFFERENT_VERSION =
  'This VS Code window runs a different version of SFCC Sandbox Switcher. The person has to ' +
  'update the extension in every editor they use and reload the window.';

export const STATE_FILE = 'window.json';
export const REQUEST = '.request.json';
export const TAKEN = '.taken.json';
export const ANSWER = '.answer.json';

export const windowsDir = (home: string): string => path.join(home, 'agent');

/** Written under another name first, so the other side never reads half a file. */
export function writeWhole(file: string, value: unknown): void {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value));
  fs.renameSync(temporary, file);
}

export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Running, but belonging to somebody else.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The real location, so a linked folder and its target count as the same place. */
export function realPath(target: string): string {
  try {
    return fs.realpathSync.native(target);
  } catch {
    return path.resolve(target);
  }
}

/** Whether `target` is `folder` or somewhere below it. Both must be real paths. */
export function isInside(folder: string, target: string): boolean {
  const relative = path.relative(folder, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/**
 * The connection file that `cwd` belongs to: the closest one above it, up to `folder`.
 *
 * One folder can hold several projects, while a window works on one of them. Undefined when none
 * is above `cwd`, which then belongs to whichever the window uses.
 */
export function connectionFileFor(cwd: string, folder: string): string | undefined {
  for (let dir = cwd; ; dir = path.dirname(dir)) {
    const file = ['dw.json', 'dw.js'].map((name) => path.join(dir, name)).find(fs.existsSync);
    if (file !== undefined) {
      return realPath(file);
    }
    if (dir === folder || !isInside(folder, dir) || path.dirname(dir) === dir) {
      return undefined;
    }
  }
}

/** Names come from files, so they are kept to one short line. */
function clean(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim().slice(0, 80);
}

function nameOf(sandbox: NamedSandbox): string {
  const id = clean(sandbox.id);
  const label = clean(sandbox.label ?? '');
  return label === '' || label === id ? id : `${id} ("${label}")`;
}

/** What `sandbox status` says. Plain sentences, because the reader is a person or a chat. */
export function describe(state: WindowState): string {
  if (state.problem !== undefined) {
    return clean(state.problem);
  }
  const lines: string[] = [];
  if (state.hostname === undefined) {
    lines.push('No sandbox is chosen: dw.json has no address.');
  } else {
    const address = clean(state.hostname);
    const version =
      state.codeVersion === undefined ? '' : `, code version ${clean(state.codeVersion)}`;
    lines.push(
      state.current === undefined
        ? `Current sandbox: ${address}${version}. It is not in the saved list.`
        : `Current sandbox: ${nameOf(state.current)}, ${address}${version}` +
            (state.current.protected ? '. It is protected.' : ''),
    );
  }
  if (state.disagreement !== undefined) {
    lines.push(clean(state.disagreement));
  }
  lines.push(
    state.sandboxes.length === 0
      ? 'No sandboxes are saved yet.'
      : `Available: ${state.sandboxes
          .map((sandbox) => nameOf(sandbox) + (sandbox.protected ? ' (protected)' : ''))
          .join(', ')}`,
  );
  if (state.project !== undefined) {
    lines.push(`Project: ${state.project}`);
  }
  return lines.join('\n');
}
