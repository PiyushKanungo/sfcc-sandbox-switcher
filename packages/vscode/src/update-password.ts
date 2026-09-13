/**
 * Dealing with a Business Manager password that has changed (R7).
 *
 * Many SFCC teams authenticate to every instance with the same account, and corporate policy
 * expires it on a fixed cycle. Left alone, that means switching to each sandbox in turn and
 * retyping the same password once per instance — tedious enough that people paste it into a
 * text file to get through it, which is the behaviour this extension exists to eliminate.
 *
 * Two ways out, because they fail differently rather than because one is a worse version of
 * the other:
 *
 * - **Update** takes the new password once and writes it to several accounts. Less typing,
 *   but it writes whatever you typed without any way to check it: a typo becomes several
 *   instances that silently fail to upload, with nothing pointing at the cause.
 * - **Forget** removes stored passwords so the next switch asks again. More typing, spread
 *   over the days you actually visit each instance — but it cannot store a wrong value, and
 *   it is the only option that copes with instances whose passwords have diverged.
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

  // The instance in use is marked in the list rather than preselected: it is usually the one
  // that just stopped working, but choosing it for the developer would be a guess.
  const target = await vscode.window.showQuickPick(
    accounts.map((account) => ({
      label: sandboxLabel(account.sandbox),
      description: account.username,
      detail:
        account.sandbox.hostname +
        (account.sandbox.hostname === session.hostname ? ' · currently active' : ''),
      account,
    })),
    {
      title: 'Update password — which sandbox?',
      placeHolder: 'You can extend this to other sandboxes on the same account next',
    },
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
      { title: 'Apply this password to…', placeHolder: 'The password has not been saved yet' },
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

/**
 * Forget every stored password, so the next switch to each instance asks again.
 *
 * The blunt instrument, and deliberately so. It cannot write a wrong value, it needs no
 * knowledge of what the new password is, and it is the only thing here that copes with
 * instances whose passwords have diverged. The cost is retyping, spread across the days the
 * developer actually visits each instance.
 *
 * @returns true when anything was removed.
 */
async function forgetAllPasswords(
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
): Promise<boolean> {
  const accounts = accountsFor(session);

  // Only entries that actually exist, so the confirmation states a real number rather than
  // the size of the sandbox list.
  const stored: Account[] = [];
  for (const account of accounts) {
    if ((await secrets.get(credentialAccount(account.username, account.sandbox.hostname))) !== undefined) {
      stored.push(account);
    }
  }

  if (stored.length === 0) {
    void vscode.window.showInformationMessage('There are no stored passwords to forget.');
    return false;
  }

  const usernames = [...new Set(stored.map((account) => account.username))];

  // Modal: this is unrecoverable, and the developer is about to lose the ability to upload
  // until they have the new password to hand.
  const confirmed = await vscode.window.showWarningMessage(
    stored.length === 1
      ? 'Forget the stored password for 1 sandbox?'
      : `Forget the stored passwords for ${stored.length} sandboxes?`,
    {
      modal: true,
      detail:
        `${usernames.length === 1 ? 'Account' : 'Accounts'}: ${usernames.join(', ')}.

` +
        'You will be asked for the password again the next time you switch to each one. ' +
        'dw.json keeps the password it already has, so uploads use that until you re-enter it.',
    },
    'Forget them',
  );
  if (confirmed !== 'Forget them') {
    return false;
  }

  for (const account of stored) {
    await secrets.delete(credentialAccount(account.username, account.sandbox.hostname));
  }

  await offerToReplaceActivePassword(
    session,
    secrets,
    stored.length === 1
      ? 'Forgot 1 stored password. You will be asked for it on the next switch.'
      : `Forgot ${stored.length} stored passwords. You will be asked for each on the next switch.`,
  );
  return true;
}

/**
 * After clearing a credential, offer to replace the one the active instance is still using.
 *
 * Every way of removing a stored password leaves the same hole, so this is shared rather than
 * special-cased in each: the prompt that would normally collect a password happens on a
 * *switch*, and the developer cannot switch to the instance they are already on. Without this
 * they would have to switch away and back to recover.
 *
 * Deliberately not triggered merely by the absence of a stored password. A fresh install on a
 * project whose `dw.json` already has a working password has nothing stored either, and
 * prompting there would be asking for something nobody needs. What justifies the prompt is
 * that something was just removed.
 *
 * `dw.json` carries its own copy and Prophet reads it from there, so uploads keep using the
 * old value until it is replaced — true from the moment the password was rotated, well before
 * anything here runs.
 *
 * Offered rather than forced: someone who has just cleared a password may not have the new
 * one to hand.
 */
export async function offerToReplaceActivePassword(
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
  headline: string,
): Promise<void> {
  const active = accountsFor(session).find(
    (account) => account.sandbox.hostname === session.hostname,
  );
  if (active === undefined) {
    void vscode.window.showInformationMessage(headline);
    return;
  }

  // Nothing to replace if one arrived from elsewhere in the meantime.
  if ((await secrets.get(credentialAccount(active.username, active.sandbox.hostname))) !== undefined) {
    void vscode.window.showInformationMessage(headline);
    return;
  }

  const choice = await vscode.window.showInformationMessage(
    headline,
    {
      detail:
        `Uploads to ${sandboxLabel(active.sandbox)} will keep using the password already in ` +
        'dw.json until you enter the new one.',
    },
    'Enter it now',
    'Later',
  );
  if (choice !== 'Enter it now') {
    return;
  }

  const password = await vscode.window.showInputBox({
    title: `New password for ${active.username}`,
    prompt: 'Stored in your operating system keychain, and written to dw.json for this instance.',
    password: true,
    ignoreFocusOut: true,
  });
  if (password === undefined || password === '') {
    return;
  }

  await secrets.set(credentialAccount(active.username, active.sandbox.hostname), password);
  applyDwJsonPatch(session.file, { password });

  void vscode.window.showInformationMessage(
    `Updated ${sandboxLabel(active.sandbox)}. Uploads will use the new password from now on.`,
  );
}

/**
 * Offer both ways of dealing with a changed password.
 *
 * Fronted by one button rather than two commands: from the developer's side this is a single
 * moment — "my password changed" — and the choice is only about how much they want to type
 * now versus later.
 */
export async function handlePasswordChange(
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
): Promise<boolean> {
  const picked = await vscode.window.showQuickPick(
    [
      {
        label: '$(key) Update password…',
        detail: 'Set a new password for one sandbox, or for every sandbox sharing its account',
        run: () => updatePassword(session, secrets),
      },
      {
        label: '$(trash) Forget all stored passwords',
        detail: 'Ask for the password again the next time you switch to each sandbox',
        run: () => forgetAllPasswords(session, secrets),
      },
    ],
    { title: 'Business Manager password' },
  );

  return picked === undefined ? false : picked.run();
}
