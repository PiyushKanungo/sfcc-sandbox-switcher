/**
 * Saying that a key is about to run out, while there is still time to do something.
 *
 * An expired WebDAV key looks like a broken upload, and the retries that follow can lock the
 * account. Said once when a key is close and once when it is past, then remembered.
 */

import { sandboxLabel } from '@dw-json-manager/core';
import * as vscode from 'vscode';
import type { SecretStorageCredentialStore } from './secret-storage';
import type { Session } from './session';
import { expiryOf, readKey, signInTargets } from './sign-ins';

export async function warnAboutExpiry(
  session: Session,
  secrets: SecretStorageCredentialStore,
  memory: vscode.Memento | undefined,
): Promise<void> {
  if (session.kind !== 'ready' || memory === undefined) {
    return;
  }

  const due: string[] = [];
  for (const { sandbox, account } of signInTargets(session)) {
    const key = await readKey(secrets, account);
    if (key === undefined) {
      continue;
    }
    const { state, text } = expiryOf(key);
    // The date is part of it, so a replacement key starts afresh.
    const said = `expiry:${account}:${key.savedAt?.toISOString() ?? ''}`;
    if ((state !== 'soon' && state !== 'past') || memory.get<string>(said) === state) {
      continue;
    }
    await memory.update(said, state);
    due.push(`${sandboxLabel(sandbox)}: ${text.replace('Exp', 'exp')}`);
  }
  if (due.length === 0) {
    return;
  }

  const open = 'Passwords and keys';
  const choice = await vscode.window.showWarningMessage(
    due.length === 1
      ? `A WebDAV key needs replacing. ${due[0]}.`
      : `${due.length} WebDAV keys need replacing. ${due.join('. ')}.`,
    open,
  );
  if (choice === open) {
    await vscode.commands.executeCommand('sfccSandboxSwitcher.updatePassword');
  }
}
