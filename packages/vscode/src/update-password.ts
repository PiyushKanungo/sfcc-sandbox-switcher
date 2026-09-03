/**
 * Rotating a Business Manager password (R7).
 *
 * Many SFCC teams authenticate to every instance with the same Business Manager account, and
 * corporate policy expires it on a fixed cycle. Without this, a rotation means switching to
 * each sandbox in turn and retyping the same password once per instance — tedious enough that
 * people paste it into a text file to get through it, which is the behaviour this extension
 * exists to eliminate.
 *
 * Credentials stay keyed per `username@hostname` rather than being pooled into one shared
 * entry. Pooling would make rotation a single write, but it would also mean the password for
 * a shared QA box and a personal dev box are literally the same stored secret, so revoking
 * one revokes all. Writing the same value to several accounts costs nothing and keeps each
 * instance independently forgettable.
 */

import {
  type Sandbox,
  applyDwJsonPatch,
  credentialAccount,
  sandboxLabel,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';
import type { SecretStorageCredentialStore } from './secret-storage';
import type { Session } from './session';

/** A sandbox paired with the username its credential is filed under. */
interface Account {
  sandbox: Sandbox;
  username: string;
}

/**
 * Sandboxes that have a username to file a credential against.
 *
 * An entry with no username has nowhere to store a password, so it is left out rather than
 * silently skipped later.
 */
function accountsFor(session: Session & { kind: 'ready' }): Account[] {
  const fallback = typeof session.dwJson.username === 'string' ? session.dwJson.username : undefined;

  return session.sandboxes.flatMap((sandbox) => {
    const username = sandbox.username ?? fallback;
    return username === undefined || username === '' ? [] : [{ sandbox, username }];
  });
}

interface ScopeItem extends vscode.QuickPickItem {
  accounts: Account[];
}

/** Offer the scopes that make sense for this list, rather than a fixed menu. */
function scopeChoices(accounts: Account[], username: string): ScopeItem[] {
  const sameUser = accounts.filter((account) => account.username === username);
  const choices: ScopeItem[] = [];

  if (sameUser.length > 1) {
    choices.push({
      label: `$(key) Every sandbox using ${username}`,
      description: `${sameUser.length} sandboxes`,
      detail: 'One Business Manager account across several instances — the usual case',
      accounts: sameUser,
    });
  }

  const others = accounts.filter((account) => account.username !== username);
  if (others.length > 0) {
    choices.push({
      label: '$(key) Every sandbox in my list',
      description: `${accounts.length} sandboxes`,
      detail: 'Including those filed under a different username',
      accounts,
    });
  }

  return choices;
}

/**
 * Update a stored password, optionally across several instances at once.
 *
 * @returns true when something was written.
 */
export async function updatePassword(
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
): Promise<boolean> {
  const accounts = accountsFor(session);
  if (accounts.length === 0) {
    void vscode.window.showInformationMessage(
      'No sandbox has a username configured, so there is nothing to store a password against.',
    );
    return false;
  }

  // Default to whatever the workspace is pointed at, since that is usually the one that just
  // stopped working.
  const active = accounts.find((account) => account.sandbox.hostname === session.hostname);

  const target = await vscode.window.showQuickPick(
    accounts.map((account) => ({
      label: sandboxLabel(account.sandbox),
      description: account.username,
      detail:
        account.sandbox.hostname +
        (account.sandbox.hostname === session.hostname ? ' · currently active' : ''),
      account,
    })),
    { title: 'Update password — which sandbox?', placeHolder: active?.sandbox.hostname },
  );
  if (target === undefined) {
    return false;
  }

  const username = target.account.username;

  const password = await vscode.window.showInputBox({
    title: `New password for ${username}`,
    prompt: 'Stored in your operating system keychain, not in any file.',
    password: true,
    // The one prompt worth pinning open: a password is usually being copied from elsewhere.
    ignoreFocusOut: true,
  });
  if (password === undefined || password === '') {
    return false;
  }

  // Scope is asked *after* the password, so backing out of this question leaves nothing
  // half-applied, and so the question is not asked at all when there is only one answer.
  let chosen: Account[] = [target.account];
  const choices = scopeChoices(accounts, username);

  if (choices.length > 0) {
    const scope = await vscode.window.showQuickPick(
      [
        {
          label: '$(key) Just this sandbox',
          description: sandboxLabel(target.account.sandbox),
          detail: 'Leave every other stored password alone',
          accounts: [target.account],
        },
        ...choices,
      ],
      { title: 'Apply this password to…' },
    );
    if (scope === undefined) {
      return false;
    }
    chosen = scope.accounts;
  }

  for (const account of chosen) {
    await secrets.set(credentialAccount(account.username, account.sandbox.hostname), password);
  }

  // dw.json carries its own copy of the password, so rotating the keychain entry for the
  // instance you are currently pointed at would otherwise leave uploads failing with the old
  // value until the next switch — the rotation would look like it had not worked.
  let refreshedActive = false;
  if (
    session.hostname !== undefined &&
    chosen.some((account) => account.sandbox.hostname === session.hostname)
  ) {
    applyDwJsonPatch(session.file, { password });
    refreshedActive = true;
  }

  const summary =
    chosen.length === 1
      ? `Updated the stored password for ${sandboxLabel(chosen[0]!.sandbox)}.`
      : `Updated the stored password for ${chosen.length} sandboxes.`;

  void vscode.window.showInformationMessage(
    refreshedActive ? `${summary} dw.json has been updated too.` : summary,
  );

  return true;
}
