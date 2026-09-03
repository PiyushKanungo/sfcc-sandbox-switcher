/**
 * Removing a sandbox from a list (R5).
 *
 * Removing the entry never touches the instance, and the placeholder says so — the word
 * "remove" next to a production hostname deserves that reassurance.
 */

import { credentialAccount, removeSandbox, sandboxLabel } from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { listFileFor } from './list-files';
import type { SecretStorageCredentialStore } from './secret-storage';
import type { Session } from './session';

/**
 * Run the remove flow.
 *
 * @returns true when the list changed, so the caller knows to refresh.
 */
export async function runRemoveSandbox(
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
): Promise<boolean> {
  if (session.sandboxes.length === 0) {
    void vscode.window.showInformationMessage('There are no sandboxes to remove.');
    return false;
  }

  const picked = await vscode.window.showQuickPick(
    session.sandboxes.map((sandbox) => ({
      label: sandboxLabel(sandbox),
      description: sandbox.hostname,
      detail: sandbox.source === 'user' ? 'Personal list' : 'Project list',
      sandbox,
    })),
    {
      title: 'Remove a sandbox',
      placeHolder: 'This only removes the entry, not the instance',
    },
  );
  if (picked === undefined) {
    return false;
  }

  const file = listFileFor(picked.sandbox, session);

  try {
    const removed = removeSandbox(file, picked.sandbox.id);
    if (!removed) {
      void vscode.window.showWarningMessage(
        `"${picked.sandbox.id}" was not found in its list file. It may have been edited elsewhere.`,
      );
      return false;
    }
    vscode.window.setStatusBarMessage(`$(check) Removed ${sandboxLabel(picked.sandbox)}`, 4000);
    await offerToForgetPassword(picked.sandbox, session, secrets);
    return true;
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not remove sandbox: ${(error as Error).message}`);
    return false;
  }
}

/**
 * Offer to forget the password for a sandbox that has just been removed.
 *
 * A credential outliving the entry it belongs to is a secret nobody is tracking any more —
 * it will not appear in the list, the picker, or diagnostics, so nothing will ever remind the
 * user it is there. Asked rather than assumed, because removing an entry from a personal list
 * is not the same as losing access to the instance, and re-entering a Business Manager
 * password is a genuine nuisance.
 */
async function offerToForgetPassword(
  sandbox: { hostname: string; username?: string },
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
): Promise<void> {
  const username =
    sandbox.username ??
    (typeof session.dwJson.username === 'string' ? session.dwJson.username : undefined);
  if (username === undefined || username === '') {
    return;
  }

  const account = credentialAccount(username, sandbox.hostname);
  if ((await secrets.get(account)) === undefined) {
    return;
  }

  const choice = await vscode.window.showInformationMessage(
    'A stored password for that instance is still in your keychain.',
    'Forget it',
    'Keep it',
  );
  if (choice === 'Forget it') {
    await secrets.delete(account);
    void vscode.window.showInformationMessage('Password forgotten.');
  }
}
