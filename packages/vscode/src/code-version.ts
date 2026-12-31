/**
 * Making sure every sandbox has a code version of its own.
 *
 * A sandbox saved without one used to run on whatever the previous sandbox left in `dw.json`,
 * so code went to a version nobody had chosen for it. It is asked for once, on the first switch.
 */

import {
  type Sandbox,
  readConfigEntries,
  sandboxLabel,
  shortenHostname,
  updateSandbox,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { isShared, listFileFor } from './list-files';
import type { Session } from './session';
import { isTemporary } from './temporary';

type Ready = Session & { kind: 'ready' };

/** The version already chosen for a sandbox, in the list or in the file's own `configs`. */
export function chosenCodeVersion(
  sandbox: Pick<Sandbox, 'hostname' | 'codeVersion'>,
  session: Ready,
): string | undefined {
  return (
    sandbox.codeVersion ??
    readConfigEntries(session.dwJson).find((entry) => entry.hostname === sandbox.hostname)
      ?.codeVersion
  );
}

/** Said before writing somewhere other people read. */
export const sharedNote = (sandbox: Sandbox, session: Ready): string =>
  isShared(listFileFor(sandbox, session), session)
    ? ' It is saved in the list you share with your team.'
    : '';

/**
 * Ask which version a sandbox uses. There is no way to leave it blank, only to back out.
 *
 * @param saved false for an address that is not in any list, so there is nowhere to keep it.
 */
export async function askForCodeVersion(
  sandbox: Sandbox,
  saved: boolean,
  session: Ready,
): Promise<string | undefined> {
  const current = session.codeVersion ?? '';
  const previous =
    session.active !== undefined
      ? sandboxLabel(session.active)
      : shortenHostname(session.hostname ?? '');
  const entered = await vscode.window.showInputBox({
    title: `Code version for ${sandboxLabel(sandbox)}`,
    prompt:
      `"${current}" is the one you use on ${previous}. Change it if this sandbox uses another.` +
      (saved ? ` You are only asked once.${sharedNote(sandbox, session)}` : ''),
    placeHolder: 'version1',
    value: current,
    // Mid-switch, and looking the version up elsewhere must not abandon it.
    ignoreFocusOut: true,
    validateInput: (value) => (value.trim() === '' ? 'Enter the code version.' : undefined),
  });
  return entered?.trim();
}

/** Keep an answer, without letting a list that cannot be written undo a finished switch. */
export function saveCodeVersion(sandbox: Sandbox, codeVersion: string, session: Ready): boolean {
  try {
    if (updateSandbox(listFileFor(sandbox, session), sandbox.id, { codeVersion })) {
      return true;
    }
  } catch {
    // Reported below: either way the list does not have it.
  }
  void vscode.window.showWarningMessage(
    `The code version of "${sandboxLabel(sandbox)}" could not be saved to your list.`,
  );
  return false;
}

/**
 * Remember the version of a sandbox being left, when only `dw.json` knows it.
 *
 * Never in a shared list: which version somebody works in is not their team's business until
 * they say so. That sandbox asks when it is used again.
 */
export function keepCodeVersion(session: Ready): void {
  const leaving = session.active;
  if (
    leaving === undefined ||
    session.codeVersion === undefined ||
    isTemporary(session, 'codeVersion') ||
    chosenCodeVersion(leaving, session) !== undefined ||
    isShared(listFileFor(leaving, session), session)
  ) {
    return;
  }
  saveCodeVersion(leaving, session.codeVersion, session);
}
