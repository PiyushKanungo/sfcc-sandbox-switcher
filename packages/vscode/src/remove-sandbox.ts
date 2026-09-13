/**
 * Removing a sandbox from a list (R5).
 *
 * One implementation, used by both the command palette and the row's overflow menu. They used
 * to be separate and had drifted: the palette route removed an entry without confirming at
 * all, while the row route asked first. Two answers to "is this destructive enough to
 * confirm?" is one too many, and the less careful one was the one a stranger would find first.
 */

import { credentialAccount, removeSandbox, sandboxLabel, type Sandbox } from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { listFileFor } from './list-files';
import type { SecretStorageCredentialStore } from './secret-storage';
import type { Session } from './session';

/**
 * Remove one already-chosen sandbox, confirming first.
 *
 * @returns true when the list changed, so the caller knows to refresh.
 */
export async function removeSandboxEntry(
  sandbox: Sandbox,
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
): Promise<boolean> {
  // Modal, because a list entry is often the only record of a sandbox written down anywhere,
  // and by the time this appears the row it came from is no longer on screen to check against.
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
  await offerToForgetPassword(sandbox, session, secrets);
  return true;
}

/**
 * Pick a sandbox, then remove it.
 *
 * @returns true when the list changed.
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

  return removeSandboxEntry(picked.sandbox, session, secrets);
}

/**
 * Offer to forget the password of a sandbox that has just been removed.
 *
 * A credential outliving the entry it belongs to is a secret nothing will ever surface again —
 * it will not appear in the list, the picker, or diagnostics. Asked rather than assumed,
 * because removing an entry from a personal list is not the same as losing access to the
 * instance, and re-entering a Business Manager password is a genuine nuisance.
 */
async function offerToForgetPassword(
  sandbox: Sandbox,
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
