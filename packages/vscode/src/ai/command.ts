/**
 * The `sandbox` command: `sandbox status` and `sandbox switch <name>`.
 *
 * It decides nothing. Status is what the window wrote down, and a switch is a request the
 * window may refuse. With no window open on the project there is nobody to ask, and it says so.
 */

import * as fs from 'fs';
import * as path from 'path';
import {
  ANSWER,
  DIFFERENT_VERSION,
  PROTOCOL,
  REQUEST,
  STATE_FILE,
  type SwitchAnswer,
  type SwitchRequest,
  type WindowState,
  connectionFileFor,
  describe,
  isInside,
  isRunning,
  realPath,
  windowsDir,
  writeWhole,
} from './mailbox';

const USAGE = [
  'sandbox status          which sandbox this project uses, and the others available',
  'sandbox switch <name>   switch to another saved sandbox, through VS Code',
].join('\n');

export interface Outcome {
  code: number;
  text: string;
}

export interface Limits {
  /** How long the window has to notice the request. */
  notice: number;
  /**
   * How long to wait in all, a person's answer included. Under two minutes, which is when
   * Claude Code stops a command. A tool that stops sooner does not hear what happened, but
   * nothing is switched behind its back either: a yes after that is ignored.
   */
  answer: number;
}

const LIMITS: Limits = { notice: 8000, answer: 110_000 };

interface OpenWindow {
  dir: string;
  state: WindowState;
  writtenAt: number;
}

const failed = (text: string): Outcome => ({ code: 1, text });
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function openWindows(home: string): OpenWindow[] {
  let names: string[];
  try {
    names = fs.readdirSync(windowsDir(home));
  } catch {
    return [];
  }
  const found: OpenWindow[] = [];
  for (const name of names) {
    // Left behind by a window that crashed.
    if (!/^\d+$/.test(name) || !isRunning(Number(name))) {
      continue;
    }
    const dir = path.join(windowsDir(home), name);
    const file = path.join(dir, STATE_FILE);
    try {
      const state = JSON.parse(fs.readFileSync(file, 'utf8')) as WindowState;
      if (!Array.isArray(state.folders)) {
        continue;
      }
      found.push({
        dir,
        state,
        writtenAt: fs.statSync(file).mtimeMs,
      });
    } catch {
      // Closing at this very moment, which is the same as closed.
    }
  }
  return found;
}

/** The window for this folder: the closest one, then the one used last. */
function windowFor(
  cwd: string,
  windows: OpenWindow[],
): { window: OpenWindow; folder: string } | undefined {
  const matches = windows.flatMap((window) =>
    window.state.folders
      .filter((folder) => isInside(folder, cwd))
      .map((folder) => ({ window, folder })),
  );
  matches.sort((a, b) => b.folder.length - a.folder.length || b.window.writtenAt - a.window.writtenAt);
  return matches[0];
}

async function requestSwitch(
  window: OpenWindow,
  name: string,
  cwd: string,
  limits: Limits,
): Promise<Outcome> {
  const id = path.join(window.dir, `${process.pid}-${Date.now()}`);
  const request: SwitchRequest = { protocol: PROTOCOL, name, cwd, pid: process.pid };
  writeWhole(id + REQUEST, request);

  const started = Date.now();
  let taken = false;
  while (Date.now() - started < limits.answer) {
    if (fs.existsSync(id + ANSWER)) {
      const answer = JSON.parse(fs.readFileSync(id + ANSWER, 'utf8')) as SwitchAnswer;
      fs.unlinkSync(id + ANSWER);
      return { code: answer.ok ? 0 : 1, text: answer.message };
    }
    if (!taken && Date.now() - started > limits.notice) {
      // Only one side can remove the request, so a switch cannot start after this gives up.
      try {
        fs.unlinkSync(id + REQUEST);
        return failed('VS Code did not answer, so nothing was switched. Reload its window and try again.');
      } catch {
        taken = true;
      }
    }
    await pause(100);
  }
  // Not a promise: the switch may be finishing at this very moment.
  return failed(
    'No answer from VS Code yet. It may be showing a question that the person has to answer. ' +
      'Tell them to look there, and run `sandbox status` to see which sandbox is in use.',
  );
}

/** @param home the extension's own folder under the home directory. */
export async function runCommand(
  args: readonly string[],
  home: string,
  cwd: string,
  limits: Limits = LIMITS,
): Promise<Outcome> {
  const [verb, ...rest] = args;
  // Joined, so a name with a space works without quotes.
  const name = rest.join(' ').trim();
  if (!(verb === 'status' && name === '') && !(verb === 'switch' && name !== '')) {
    const asked = verb === undefined || /^(-h|--help|help)$/.test(verb);
    return { code: asked ? 0 : 2, text: USAGE };
  }

  const here = realPath(cwd);
  const windows = openWindows(home);
  const match = windowFor(here, windows);
  if (match === undefined) {
    const others = [...new Set(windows.flatMap((other) => other.state.folders))];
    return failed(
      others.length === 0
        ? 'This works while the project is open in VS Code, and no project with a dw.json is.'
        : `VS Code is not open on ${here}. It is open on: ${others.join(', ')}. ` +
            'Run this from the project it is about.',
    );
  }

  const { window, folder } = match;
  if (window.state.protocol !== PROTOCOL) {
    return failed(DIFFERENT_VERSION);
  }
  const file = connectionFileFor(here, folder);
  if (file !== undefined && file !== window.state.file) {
    return failed(
      `VS Code is working with ${window.state.file ?? 'no dw.json'}, and this folder belongs to ` +
        `${file}. The person has to open that project in a VS Code window of its own.`,
    );
  }

  if (verb === 'status' || window.state.problem !== undefined) {
    const text = describe(window.state);
    return window.state.problem === undefined ? { code: 0, text } : failed(text);
  }
  return requestSwitch(window, name, here, limits);
}
