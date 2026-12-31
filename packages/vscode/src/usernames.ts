/**
 * Who signs in to each sandbox, for the ones whose list does not say.
 *
 * A project list leaves the username out, so that everybody signs in as themselves. The one in
 * `dw.json` belongs to the sandbox in use, and somebody can have a different one on the next.
 * So it is remembered per address, on this computer only. A username in a list always wins.
 */

import { type Sandbox, credentialAccount, shortenHostname } from '@dw-json-manager/core';
import * as vscode from 'vscode';
import type { SecretStorageCredentialStore } from './secret-storage';
import { type Ready, signInFor } from './sign-ins';
import { usualUsername } from './temporary';

const KEY = 'usernames';

let memory: vscode.Memento | undefined;
let known: Record<string, string> = {};

/** Where to remember them. Called once, when the extension starts. */
export function rememberUsernamesIn(memento: vscode.Memento | undefined): void {
  memory = memento;
  known = {};
}

/** Read afresh, because another window may have added one. */
const all = (): Record<string, string> => ({
  ...known,
  ...memory?.get<Record<string, string>>(KEY),
});

function put(usernames: Record<string, string>): void {
  known = usernames;
  void memory?.update(KEY, usernames);
}

export function rememberUsername(hostname: string, username: string): void {
  if (all()[hostname] !== username) {
    put({ ...all(), [hostname]: username });
  }
}

export function forgetUsername(hostname: string): void {
  const { [hostname]: _, ...rest } = all();
  put(rest);
}

export function rememberedUsername(hostname: string): string | undefined {
  return all()[hostname];
}

/** The username for a sandbox, when that is known rather than assumed. */
export function knownUsername(sandbox: Sandbox, session: Ready): string | undefined {
  return (
    sandbox.username ??
    (sandbox.hostname === session.hostname ? session.username : undefined) ??
    rememberedUsername(sandbox.hostname)
  );
}

/**
 * The one other username that something is already saved for on this sandbox.
 *
 * Somebody who has signed in here before should not be asked who they are.
 */
export async function usernameWithSignIn(
  hostname: string,
  session: Ready,
  secrets: SecretStorageCredentialStore,
): Promise<string | undefined> {
  const candidates = new Set(
    [
      usualUsername(session),
      ...session.sandboxes.map((sandbox) => sandbox.username),
      ...Object.values(all()),
    ].filter((name): name is string => name !== undefined && name !== ''),
  );
  const found: string[] = [];
  for (const username of candidates) {
    if ((await signInFor(secrets, credentialAccount(username, hostname))) !== undefined) {
      found.push(username);
    }
  }
  return found.length === 1 ? found[0] : undefined;
}

/** Ask who signs in, suggesting the usual one without assuming it. */
export async function askForUsername(
  hostname: string,
  session: Ready,
): Promise<string | undefined> {
  const listed = [
    ...new Set(
      session.sandboxes
        .map((sandbox) => sandbox.username)
        .filter((name): name is string => name !== undefined && name !== ''),
    ),
  ];
  const suggested = usualUsername(session) ?? (listed.length === 1 ? listed[0] : undefined);
  const entered = await vscode.window.showInputBox({
    title: `Business Manager username for ${shortenHostname(hostname)}`,
    prompt: 'Remembered for this sandbox on this computer, so you are only asked once.',
    placeHolder: 'first.last@example.com',
    ...(suggested === undefined ? {} : { value: suggested }),
    // Pinned open for the same reason as the password prompt that follows it: this is
    // mid-switch, and clicking away to look the username up would abandon the whole flow.
    ignoreFocusOut: true,
    validateInput: (value) =>
      value.trim() === '' ? 'Enter the Business Manager username.' : undefined,
  });
  return entered?.trim() === '' ? undefined : entered?.trim();
}
