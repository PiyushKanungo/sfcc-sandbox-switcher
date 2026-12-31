/**
 * Details in `dw.json` that somebody chose not to save.
 *
 * They stay in the file and work until the next switch. A switch normally makes sure nothing in
 * the file is lost, which here would save, or ask about, exactly what they said no to.
 *
 * Only the names of the fields are remembered, never a password, so this can outlive a reload.
 */

import type * as vscode from 'vscode';
import type { Session } from './session';

export type Detail = 'hostname' | 'codeVersion' | 'username' | 'webdavHostname' | 'password';

interface Temporary {
  details: Detail[];
  /** Who signed in before the username became temporary, for sandboxes that do not say. */
  username?: string;
}

type Ready = Session & { kind: 'ready' };

const KEY = 'temporaryDetails';

let memory: vscode.Memento | undefined;
let known: Record<string, Temporary> = {};

/** Where to remember it. Called once, when the extension starts. */
export function rememberTemporaryIn(memento: vscode.Memento | undefined): void {
  memory = memento;
  known = { ...memento?.get<Record<string, Temporary>>(KEY) };
}

/** Per sandbox as well as per file, because an address can be changed by hand too. */
const keyOf = (session: Ready): string => `${session.file}|${session.hostname ?? ''}`;

function put(changes: Record<string, Temporary>): void {
  known = { ...known, ...changes };
  void memory?.update(KEY, known);
}

const current = (session: Ready): Temporary | undefined => known[keyOf(session)];

export function isTemporary(session: Ready, detail: Detail): boolean {
  return current(session)?.details.includes(detail) === true;
}

export function markTemporary(session: Ready, details: Detail[], previousUsername?: string): void {
  if (session.hostname === undefined) {
    return;
  }
  const before = current(session);
  const username =
    before?.username ?? (details.includes('username') ? previousUsername : undefined);
  put({
    [keyOf(session)]: {
      details: [...new Set([...(before?.details ?? []), ...details])],
      ...(username === undefined ? {} : { username }),
    },
  });
}

/** These are saved now, or have been changed again and not been asked about yet. */
export function unmarkTemporary(session: Ready, details: Detail[]): void {
  const before = current(session);
  if (before !== undefined) {
    put({
      [keyOf(session)]: {
        ...before,
        details: before.details.filter((detail) => !details.includes(detail)),
      },
    });
  }
}

/** A switch puts saved details back, so nothing in the file is temporary any more. */
export function forgetTemporary(session: Ready): void {
  known = Object.fromEntries(
    Object.entries(known).filter(([key]) => !key.startsWith(`${session.file}|`)),
  );
  void memory?.update(KEY, known);
}

/** Who normally signs in, for a sandbox that does not say. */
export function usualUsername(session: Ready): string | undefined {
  return isTemporary(session, 'username')
    ? (current(session)?.username ?? session.username)
    : session.username;
}
