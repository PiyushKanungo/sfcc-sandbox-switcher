/**
 * The overflow menu on a sandbox row.
 *
 * Most of what this extension can do was reachable only from the command palette, which is a
 * fine place for a power user and an invisible one for everybody else — a developer handed
 * this extension by a colleague has no reason to suspect five of its eight commands exist.
 *
 * These are the actions that apply to *one* sandbox, so they belong to the row rather than to
 * a menu somewhere else. Password rotation deliberately lives elsewhere: it usually covers
 * several instances at once, and putting it here would suggest otherwise.
 */

import {
  type Sandbox,
  businessManagerUrl,
  credentialAccount,
  removeSandbox,
  sandboxLabel,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { listFileFor } from './list-files';
import type { SecretStorageCredentialStore } from './secret-storage';
import type { Session } from './session';
import { offerToReplaceActivePassword } from './update-password';

/** What the caller should do afterwards. */
export interface ActionOutcome {
  /** The list or dw.json changed, so the session needs re-reading. */
  changed: boolean;
}

interface ActionItem extends vscode.QuickPickItem {
  run: () => Promise<boolean>;
}

/** The username a credential for this sandbox would be filed under, if there is one. */
function usernameFor(
  sandbox: Sandbox,
  session: Session & { kind: 'ready' },
): string | undefined {
  const username =
    sandbox.username ??
    (typeof session.dwJson.username === 'string' ? session.dwJson.username : undefined);
  return username === undefined || username === '' ? undefined : username;
}

async function openBusinessManager(sandbox: Sandbox): Promise<boolean> {
  await vscode.env.openExternal(vscode.Uri.parse(businessManagerUrl(sandbox.hostname)));
  return false;
}

async function forgetPassword(
  sandbox: Sandbox,
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
): Promise<boolean> {
  const username = usernameFor(sandbox, session);
  if (username === undefined) {
    void vscode.window.showInformationMessage(
      'No username is configured for this sandbox, so there is no stored password to forget.',
    );
    return false;
  }

  const account = credentialAccount(username, sandbox.hostname);
  if ((await secrets.get(account)) === undefined) {
    void vscode.window.showInformationMessage('No password is stored for this sandbox.');
    return false;
  }

  await secrets.delete(account);

  // Same rule as everywhere else: if this is the instance in use, a switch cannot collect the
  // replacement, so it is offered directly.
  await offerToReplaceActivePassword(
    session,
    secrets,
    `Forgot the stored password for ${sandboxLabel(sandbox)}.`,
  );
  return false;
}

async function removeFromList(
  sandbox: Sandbox,
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
): Promise<boolean> {
  // Modal, because a list entry is the only record of a sandbox that is not written down
  // anywhere else, and the row it was invoked from is no longer on screen to confirm against.
  const confirmed = await vscode.window.showWarningMessage(
    `Remove "${sandboxLabel(sandbox)}" from your list?`,
    {
      modal: true,
      detail: 'This removes the entry only. The instance itself is untouched.',
    },
    'Remove',
  );
  if (confirmed !== 'Remove') {
    return false;
  }

  const file = listFileFor(sandbox, session);
  try {
    if (!removeSandbox(file, sandbox.id)) {
      void vscode.window.showWarningMessage(
        `"${sandbox.id}" was not found in its list file. It may have been edited elsewhere.`,
      );
      return false;
    }
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not remove sandbox: ${(error as Error).message}`);
    return false;
  }

  vscode.window.setStatusBarMessage(`$(check) Removed ${sandboxLabel(sandbox)}`, 4000);

  // A credential outliving its entry is a secret nothing will ever remind anyone about.
  const username = usernameFor(sandbox, session);
  if (username !== undefined) {
    const account = credentialAccount(username, sandbox.hostname);
    if ((await secrets.get(account)) !== undefined) {
      const choice = await vscode.window.showInformationMessage(
        'A stored password for that instance is still in your keychain.',
        'Forget it',
        'Keep it',
      );
      if (choice === 'Forget it') {
        await secrets.delete(account);
      }
    }
  }

  return true;
}

/**
 * Show the actions for one sandbox.
 *
 * @returns whether anything changed, so the caller knows to refresh.
 */
export async function showSandboxActions(
  sandbox: Sandbox,
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
): Promise<ActionOutcome> {
  const items: ActionItem[] = [
    {
      label: '$(globe) Open Business Manager',
      detail: `Open ${sandbox.hostname} in your browser`,
      run: () => openBusinessManager(sandbox),
    },
    {
      label: '$(circle-slash) Forget stored password',
      detail: 'You will be asked for it the next time you switch here',
      run: () => forgetPassword(sandbox, session, secrets),
    },
    {
      label: '$(trash) Remove from list',
      detail: 'Removes the entry only — the instance is untouched',
      run: () => removeFromList(sandbox, session, secrets),
    },
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title: sandboxLabel(sandbox),
    placeHolder: sandbox.hostname,
  });
  if (picked === undefined) {
    return { changed: false };
  }

  return { changed: await picked.run() };
}
