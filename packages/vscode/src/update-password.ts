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
  applyPasswordUpdate,
  credentialAccount,
  sandboxLabel,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';
import type { SecretStorageCredentialStore } from './secret-storage';
import type { ProphetUploads } from './prophet';
import { type Session, readSession } from './session';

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
  const fallback = session.username;

  return session.sandboxes.flatMap((sandbox) => {
    const username = sandbox.username ?? fallback;
    return username === undefined || username === '' ? [] : [{ sandbox, username }];
  });
}

/**
 * Update a stored password.
 *
 * Asks what changed rather than which sandbox to start from. A password belongs to a Business
 * Manager account, so the account is the first thing worth naming — asking for a sandbox first
 * made the developer answer a question that, for a team sharing one login, has no meaningful
 * answer: you picked one arbitrarily and then widened it back out.
 *
 * Updating a single instance is still offered, because teams whose sandboxes have separate
 * passwords exist and this is a general tool. It is simply no longer the compulsory first step.
 *
 * There is deliberately no "every sandbox in my list" spanning several accounts. One password
 * across different logins is right for nobody except by coincidence, and offering it invites
 * overwriting a working credential with one that cannot authenticate.
 *
 * @returns true when something was written.
 */
export async function updatePassword(
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
  uploads: ProphetUploads,
): Promise<boolean> {
  const accounts = accountsFor(session);
  if (accounts.length === 0) {
    void vscode.window.showInformationMessage(
      'No sandbox has a username configured, so there is nothing to store a password against.',
    );
    return false;
  }

  const byUsername = new Map<string, Account[]>();
  for (const account of accounts) {
    byUsername.set(account.username, [...(byUsername.get(account.username) ?? []), account]);
  }

  const affected = await chooseWhatChanged(byUsername, session);
  if (affected === undefined) {
    return false;
  }

  const username = affected[0]?.username;
  if (username === undefined) {
    return false;
  }

  const password = await vscode.window.showInputBox({
    title: `New password for ${username}`,
    prompt:
      affected.length === 1
        ? `Applies to ${sandboxLabel(affected[0]!.sandbox)}. Stored in your operating system ` +
          'keychain, not in any file.'
        : `Applies to ${affected.length} sandboxes. Stored in your operating system ` +
          'keychain, not in any file.',
    password: true,
    // The one prompt worth pinning open: a password is usually copied from somewhere else.
    ignoreFocusOut: true,
  });
  if (password === undefined || password === '') {
    return false;
  }

  for (const account of affected) {
    await secrets.set(credentialAccount(account.username, account.sandbox.hostname), password);
  }

  // dw.json carries its own copy, so the instance currently pointed at would otherwise keep
  // failing with the old value until the next switch — the rotation would look like it had
  // not worked.
  const touchesActive =
    session.hostname !== undefined &&
    affected.some((account) => account.sandbox.hostname === session.hostname);
  if (touchesActive) {
    await uploads.during(
      () => applyPasswordUpdate(session.file, session.hostname ?? '', password),
      readSession,
    );
  }

  const summary =
    affected.length === 1
      ? `Updated the stored password for ${sandboxLabel(affected[0]!.sandbox)}.`
      : `Updated the stored password for ${affected.length} sandboxes.`;

  void vscode.window.showInformationMessage(
    touchesActive ? `${summary} dw.json has been updated too.` : summary,
  );

  return true;
}

interface ChangedItem extends vscode.QuickPickItem {
  /** The sandboxes this answer covers, or absent on the row that asks for one. */
  accounts?: Account[];
}

/**
 * Ask what changed: an account, or one particular sandbox.
 *
 * Skipped entirely when there is only one sandbox to speak of, since both answers would mean
 * the same thing.
 *
 * @returns the sandboxes to update, or undefined if the user backed out.
 */
async function chooseWhatChanged(
  byUsername: Map<string, Account[]>,
  session: Session & { kind: 'ready' },
): Promise<Account[] | undefined> {
  const everything = [...byUsername.values()].flat();
  if (everything.length === 1) {
    return everything;
  }

  const items: ChangedItem[] = [
    ...[...byUsername.entries()].map(([username, group]) => ({
      label: `$(key) The password for ${username}`,
      description: group.length === 1 ? '1 sandbox' : `${group.length} sandboxes`,
      detail: group.map((account) => sandboxLabel(account.sandbox)).join(' · '),
      accounts: group,
    })),
    {
      label: '$(server) Just one sandbox…',
      detail: 'For instances that do not share a password with the rest',
    },
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title: 'Update password — what changed?',
    placeHolder: 'Nothing is saved until the password is entered',
  });
  if (picked === undefined) {
    return undefined;
  }
  if (picked.accounts !== undefined) {
    return picked.accounts;
  }

  const target = await vscode.window.showQuickPick(
    everything.map((account) => ({
      label: sandboxLabel(account.sandbox),
      description: account.username,
      detail:
        account.sandbox.hostname +
        (account.sandbox.hostname === session.hostname ? ' · currently active' : ''),
      account,
    })),
    { title: 'Update password — which sandbox?' },
  );

  return target === undefined ? undefined : [target.account];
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
  uploads: ProphetUploads,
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
    'Forget passwords',
  );
  if (confirmed !== 'Forget passwords') {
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
    stored.map((account) => account.sandbox.hostname),
    uploads,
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
 * `cleared` is the set of hostnames whose credentials were just removed, and the offer is made
 * only when the active instance is one of them. Testing merely for the *absence* of a stored
 * password would prompt in two cases nobody asked for: forgetting some other sandbox's
 * password, and a fresh install on a project whose `dw.json` already carries a working one.
 * What justifies the prompt is that this instance's credential was the thing removed.
 *
 * `dw.json` carries its own copy, and Prophet keeps the one it read when its uploads started, so
 * they use the old value until both are replaced — true from the moment the password was rotated,
 * well before anything here runs.
 *
 * Offered rather than forced: someone who has just cleared a password may not have the new
 * one to hand.
 */
export async function offerToReplaceActivePassword(
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
  headline: string,
  cleared: readonly string[],
  uploads: ProphetUploads,
): Promise<void> {
  const active = accountsFor(session).find(
    (account) => account.sandbox.hostname === session.hostname,
  );
  if (active === undefined || !cleared.includes(active.sandbox.hostname)) {
    void vscode.window.showInformationMessage(headline);
    return;
  }

  // Nothing to replace if one arrived from elsewhere in the meantime.
  if ((await secrets.get(credentialAccount(active.username, active.sandbox.hostname))) !== undefined) {
    void vscode.window.showInformationMessage(headline);
    return;
  }

  // The reason lives in the message body, not in `detail`: VS Code renders `detail` only on
  // modal dialogs, so on this non-modal notification it was never shown to anyone — which
  // left the two buttons with nothing explaining why "Enter it now" is the right answer.
  const choice = await vscode.window.showInformationMessage(
    `${headline} Uploads to ${sandboxLabel(active.sandbox)} will keep using the password ` +
      'already in dw.json until you enter the new one.',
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
  await uploads.during(
    () => applyPasswordUpdate(session.file, active.sandbox.hostname, password),
    readSession,
  );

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
  uploads: ProphetUploads,
): Promise<boolean> {
  const picked = await vscode.window.showQuickPick(
    [
      {
        label: '$(key) Update password…',
        detail: 'Store a new password for an account, or for one sandbox on its own',
        run: () => updatePassword(session, secrets, uploads),
      },
      {
        label: '$(circle-slash) Forget all stored passwords',
        detail: 'Ask for the password again the next time you switch to each sandbox',
        run: () => forgetAllPasswords(session, secrets, uploads),
      },
    ],
    { title: 'Business Manager password' },
  );

  return picked === undefined ? false : picked.run();
}
