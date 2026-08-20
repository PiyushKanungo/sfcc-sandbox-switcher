/**
 * Removing a sandbox from a list (R5).
 *
 * Removing the entry never touches the instance, and the placeholder says so — the word
 * "remove" next to a production hostname deserves that reassurance.
 */

import { removeSandbox, sandboxLabel } from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { listFileFor } from './list-files';
import type { Session } from './session';

/**
 * Run the remove flow.
 *
 * @returns true when the list changed, so the caller knows to refresh.
 */
export async function runRemoveSandbox(session: Session & { kind: 'ready' }): Promise<boolean> {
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
    return true;
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not remove sandbox: ${(error as Error).message}`);
    return false;
  }
}
