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
import { offerToAdd } from './add-sandbox';
import { listFileFor } from './list-files';
import type { SecretStorageCredentialStore } from './secret-storage';
import type { Session } from './session';
import { forgetKey, readKey } from './sign-ins';
import { knownUsername } from './usernames';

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
    await offerToAdd('There are no sandboxes to remove yet.', session);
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
      title: 'Remove sandbox — which one?',
      placeHolder: 'Filter by name or address',
      // The address is shown in the description column, so it should be searchable there.
      matchOnDescription: true,
    },
  );
  if (picked === undefined) {
    return false;
  }

  return removeSandboxEntry(picked.sandbox, session, secrets);
}

/**
 * Offer to forget what is stored for a sandbox that has just been removed.
 *
 * A credential outliving the entry it belongs to is a secret nothing will ever surface again —
 * it will not appear in the list, the picker, or diagnostics. Asked rather than assumed,
 * because removing an entry from a personal list is not the same as losing access to the
 * instance, and a key cannot be looked up again once it is gone.
 */
async function offerToForgetPassword(
  sandbox: Sandbox,
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
): Promise<void> {
  const username = knownUsername(sandbox, session) ?? session.username;
  if (username === undefined || username === '') {
    return;
  }

  const account = credentialAccount(username, sandbox.hostname);
  const password = (await secrets.get(account)) !== undefined;
  const key = (await readKey(secrets, account)) !== undefined;
  if (!password && !key) {
    return;
  }
  const both = password && key;
  const what = both ? 'password and key' : key ? 'key' : 'password';

  const choice = await vscode.window.showInformationMessage(
    `Your ${what} for that sandbox ${both ? 'are' : 'is'} still in your keychain.`,
    'Forget',
    'Keep',
  );
  if (choice === 'Forget') {
    await secrets.delete(account);
    await forgetKey(secrets, account);
    void vscode.window.showInformationMessage(
      `Forgot the ${what} for ${sandboxLabel(sandbox)}.`,
    );
  }
}
