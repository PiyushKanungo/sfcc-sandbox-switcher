/**
 * Everything that can be done to a stored password or key.
 *
 * Shared by the page, the row menu, the palette and the switch itself, so a key means the same
 * thing wherever it is met. Values are typed into VS Code's own masked box and go straight to
 * the keychain; nothing here returns one to a screen.
 */

import { credentialAccount, preparePasswordUpdate, sandboxLabel } from '@dw-json-manager/core';
import * as vscode from 'vscode';
import type { ProphetUploads } from './prophet';
import type { SecretStorageCredentialStore } from './secret-storage';
import { readSession } from './session';
import {
  type Ready,
  type SignInTarget,
  forgetKey,
  readKey,
  saveKey,
  signInFor,
  signInTargets,
} from './sign-ins';
import { askForUsername, rememberUsername } from './usernames';

export interface SignInTools {
  secrets: SecretStorageCredentialStore;
  uploads: ProphetUploads;
}

const KEYCHAIN = 'Stored in your operating system keychain.';

async function askForPassword(username: string, prompt: string): Promise<string | undefined> {
  const entered = await vscode.window.showInputBox({
    title: `Business Manager password for ${username}`,
    prompt,
    password: true,
    // Pinned open: it is usually copied from somewhere else.
    ignoreFocusOut: true,
  });
  return entered === '' ? undefined : entered;
}

async function askForKey(target: SignInTarget): Promise<string | undefined> {
  const entered = await vscode.window.showInputBox({
    title: `WebDAV key for ${sandboxLabel(target.sandbox)}`,
    prompt:
      `In this sandbox's Business Manager, click your name, then Manage Access Keys, and ` +
      `choose "WebDAV File Access and UX Studio". ${KEYCHAIN}`,
    password: true,
    ignoreFocusOut: true,
    // Says nothing about what was typed, only that it cannot be a key.
    validateInput: (value) =>
      /\s/.test(value.trim()) ? 'A key has no spaces in it. Copy it again.' : undefined,
  });
  const key = entered?.trim();
  return key === '' ? undefined : key;
}

/** Put a changed sign-in into `dw.json` when it is the one in use. */
async function useNow(
  session: Ready,
  target: SignInTarget,
  value: string,
  uploads: ProphetUploads,
): Promise<boolean> {
  if (target.sandbox.hostname !== session.hostname) {
    return false;
  }
  const prepared = preparePasswordUpdate(
    session.file,
    { hostname: target.sandbox.hostname, username: target.username },
    value,
  );
  if (prepared.changed) {
    await uploads.during(prepared.write, readSession);
  }
  return prepared.changed;
}

/** An answer to "how do you sign in here?", saved only if whatever asked goes on to succeed. */
export interface NewSignIn {
  value: string;
  save: () => Promise<void>;
}

/**
 * Ask what a value that was typed into `dw.json` is, and give back how to keep it.
 *
 * A password and a key are kept apart, and nothing about the value tells which it is.
 *
 * @param replacesKey a key is saved for this sandbox, and calling this a password forgets it.
 */
export async function askPasswordOrKey(
  title: string,
  secrets: SecretStorageCredentialStore,
  found: { account: string; username: string; value: string },
  replacesKey = false,
): Promise<(() => Promise<void>) | undefined> {
  const { account, username, value } = found;
  const picked = await vscode.window.showQuickPick(
    [
      {
        label: '$(account) My Business Manager password',
        detail: replacesKey ? 'Replaces the WebDAV key saved for this sandbox' : username,
        save: async () => {
          await secrets.set(account, value);
          // It would otherwise be used instead of the password.
          await forgetKey(secrets, account);
        },
      },
      {
        label: '$(key) A WebDAV key',
        detail: 'Made in Business Manager for this sandbox',
        save: () => saveKey(secrets, account, { value, savedAt: new Date() }),
      },
    ],
    { title },
  );
  return picked?.save;
}

/**
 * Ask how to sign in to one sandbox.
 *
 * A password already saved for the same person is offered by name, so a new sandbox does not
 * mean typing it again. Never applied without asking: it may not be the right one here.
 */
export async function askForSignIn(
  target: SignInTarget,
  session: Ready,
  secrets: SecretStorageCredentialStore,
): Promise<NewSignIn | undefined> {
  const own = await secrets.get(target.account);
  const others: Array<{ name: string; value: string }> = [];
  for (const other of signInTargets(session)) {
    const value =
      other.username === target.username && other.account !== target.account
        ? await secrets.get(other.account)
        : undefined;
    if (value !== undefined) {
      others.push({ name: sandboxLabel(other.sandbox), value });
    }
  }
  const agreed = new Set(others.map((other) => other.value)).size === 1 ? others[0] : undefined;
  const reusable = own ?? agreed?.value;

  const savePassword = (value: string): NewSignIn => ({
    value,
    save: () => secrets.set(target.account, value),
  });

  interface Choice extends vscode.QuickPickItem {
    run: () => Promise<NewSignIn | undefined>;
  }
  const choices: Choice[] = [
    ...(reusable === undefined
      ? []
      : [
          {
            label: '$(account) Use my saved password',
            detail:
              own !== undefined
                ? `The one saved for ${target.username} on this sandbox`
                : `The one saved for ${target.username} on ${agreed?.name ?? ''}`,
            run: async () => savePassword(reusable),
          },
        ]),
    {
      label:
        reusable === undefined
          ? '$(account) My Business Manager password'
          : '$(account) A different password',
      detail: target.username,
      run: async () => {
        const entered = await askForPassword(
          target.username,
          `For ${sandboxLabel(target.sandbox)}. ${KEYCHAIN}`,
        );
        return entered === undefined ? undefined : savePassword(entered);
      },
    },
    {
      label: '$(key) A WebDAV key',
      detail: 'Made in Business Manager for this sandbox, and used instead of your password',
      run: async () => {
        const entered = await askForKey(target);
        return entered === undefined
          ? undefined
          : {
              value: entered,
              save: () =>
                saveKey(secrets, target.account, {
                  value: entered,
                  savedAt: new Date(),
                }),
            };
      },
    },
  ];

  const picked = await vscode.window.showQuickPick(choices, {
    title: `How do you sign in to ${sandboxLabel(target.sandbox)}?`,
  });
  return picked?.run();
}

/**
 * Make sure who signs in is known before anything is saved for them.
 *
 * A password saved under an assumed name would later look like proof that the name is right.
 */
async function withUsername(
  target: SignInTarget,
  session: Ready,
  secrets: SecretStorageCredentialStore,
): Promise<SignInTarget | undefined> {
  if (target.assumed !== true || (await signInFor(secrets, target.account)) !== undefined) {
    return target;
  }
  const { sandbox } = target;
  const username = await askForUsername(sandbox.hostname, session);
  if (username === undefined) {
    return undefined;
  }
  rememberUsername(sandbox.hostname, username);
  return { sandbox, username, account: credentialAccount(username, sandbox.hostname) };
}

/** Ask, save, and start using it if this is the sandbox in use. */
export async function addSignIn(
  asked: SignInTarget,
  session: Ready,
  { secrets, uploads }: SignInTools,
): Promise<boolean> {
  const target = await withUsername(asked, session, secrets);
  if (target === undefined) {
    return false;
  }
  const answer = await askForSignIn(target, session, secrets);
  if (answer === undefined) {
    return false;
  }
  // A password chosen here would otherwise lose to a key left behind.
  await forgetKey(secrets, target.account);
  await answer.save();
  await useNow(session, target, answer.value, uploads);
  vscode.window.setStatusBarMessage(`$(check) Saved for ${sandboxLabel(target.sandbox)}`, 4000);
  return true;
}

/** This person's sandboxes that sign in with a password, or have nothing saved. */
async function withoutKey(
  username: string,
  session: Ready,
  secrets: SecretStorageCredentialStore,
): Promise<Array<{ target: SignInTarget; password?: string }>> {
  const found: Array<{ target: SignInTarget; password?: string }> = [];
  for (const target of signInTargets(session)) {
    if (
      target.username === username &&
      (await readKey(secrets, target.account)) === undefined
    ) {
      const password = await secrets.get(target.account);
      found.push({ target, ...(password === undefined ? {} : { password }) });
    }
  }
  return found;
}

/**
 * Store a new password for everything that uses it.
 *
 * Says which sandboxes it will reach before it is typed. One holding a different value from the
 * rest starts unticked: before keys had a place of their own, pasting one as the password was
 * the only way to use it, and replacing it would lock the developer out.
 */
export async function updatePassword(
  username: string,
  session: Ready,
  { secrets, uploads }: SignInTools,
): Promise<boolean> {
  const candidates = await withoutKey(username, session, secrets);
  if (candidates.length === 0) {
    return false;
  }

  let chosen = candidates;
  if (candidates.length > 1) {
    const counts = new Map<string, number>();
    for (const { password } of candidates) {
      if (password !== undefined) {
        counts.set(password, (counts.get(password) ?? 0) + 1);
      }
    }
    const differ = counts.size > 1;
    const most = Math.max(...counts.values());
    const odd = (password: string | undefined): boolean =>
      differ && password !== undefined && (most === 1 || counts.get(password) !== most);

    const picked = await vscode.window.showQuickPick(
      candidates.map((candidate) => ({
        label: sandboxLabel(candidate.target.sandbox),
        description: odd(candidate.password)
          ? 'has a different password or key saved'
          : candidate.password === undefined
            ? 'nothing saved yet'
            : '',
        // One that only might be this person's is theirs to tick.
        picked:
          !odd(candidate.password) &&
          !(candidate.target.assumed === true && candidate.password === undefined),
        candidate,
      })),
      {
        title: `Which sandboxes use the new password for ${username}?`,
        placeHolder: 'Untick any that sign in some other way',
        canPickMany: true,
      },
    );
    if (picked === undefined || picked.length === 0) {
      return false;
    }
    chosen = picked.map((item) => item.candidate);
  }

  const password = await askForPassword(
    username,
    chosen.length === 1
      ? `The new one, for ${sandboxLabel((chosen[0] as { target: SignInTarget }).target.sandbox)}. ${KEYCHAIN}`
      : `The new one, for ${chosen.length} sandboxes. ${KEYCHAIN}`,
  );
  if (password === undefined) {
    return false;
  }

  let active = false;
  for (const { target } of chosen) {
    await secrets.set(target.account, password);
  }
  for (const { target } of chosen) {
    active = (await useNow(session, target, password, uploads)) || active;
  }
  void vscode.window.showInformationMessage(
    `Updated the password for ${chosen.length === 1 ? '1 sandbox' : `${chosen.length} sandboxes`}.` +
      (active ? ' dw.json has been updated too.' : ''),
  );
  return true;
}

/** Forget one person's password. Keys are not passwords and are left alone. */
export async function forgetPassword(
  username: string,
  session: Ready,
  tools: SignInTools,
): Promise<boolean> {
  const stored = (await withoutKey(username, session, tools.secrets)).filter(
    ({ password }) => password !== undefined,
  );
  if (stored.length === 0) {
    return false;
  }
  const names = stored.map(({ target }) => sandboxLabel(target.sandbox)).join(', ');
  const confirmed = await vscode.window.showWarningMessage(
    `Forget the password for ${username}?`,
    {
      modal: true,
      detail: `You will be asked again when you next switch to ${names}. Your keys are kept.`,
    },
    'Forget',
  );
  if (confirmed !== 'Forget') {
    return false;
  }
  for (const { target } of stored) {
    await tools.secrets.delete(target.account);
  }
  await offerReplacement(
    `Forgot the password for ${username}.`,
    stored.map(({ target }) => target),
    session,
    tools,
  );
  return true;
}

/** Save a key, or replace the one there is. */
export async function setKey(
  asked: SignInTarget,
  session: Ready,
  { secrets, uploads }: SignInTools,
): Promise<boolean> {
  const target = await withUsername(asked, session, secrets);
  if (target === undefined) {
    return false;
  }
  const { account, sandbox } = target;
  const name = sandboxLabel(sandbox);

  // Business Manager shows a key once, ever. If it was saved here as the password, that copy
  // may be the only one left, so it can be moved rather than pasted again.
  const password = await secrets.get(account);
  if (password !== undefined && (await readKey(secrets, account)) === undefined) {
    const paste = '$(key) Paste a key';
    const picked = await vscode.window.showQuickPick(
      [
        { label: paste, detail: 'It will be used instead of your password on this sandbox' },
        {
          label: '$(check) It is already saved as my password',
          detail: 'Keep using it, but treat it as a key so password changes leave it alone',
        },
      ],
      { title: `WebDAV key for ${name}` },
    );
    if (picked === undefined) {
      return false;
    }
    if (picked.label !== paste) {
      await saveKey(secrets, account, { value: password });
      await secrets.delete(account);
      return true;
    }
  }

  const value = await askForKey(target);
  if (value === undefined) {
    return false;
  }
  await saveKey(secrets, account, { value, savedAt: new Date() });
  const active = await useNow(session, target, value, uploads);
  void vscode.window.showInformationMessage(
    `Saved the WebDAV key for ${name}.${active ? ' dw.json has been updated too.' : ''}`,
  );
  return true;
}

/** Choose a sandbox that has no key yet, then save one for it. */
export async function addKey(session: Ready, tools: SignInTools): Promise<boolean> {
  const targets: SignInTarget[] = [];
  for (const target of signInTargets(session)) {
    if (target.username !== '' && (await readKey(tools.secrets, target.account)) === undefined) {
      targets.push(target);
    }
  }
  if (targets.length === 0) {
    void vscode.window.showInformationMessage(
      'Every sandbox with a username already has a key. Use Replace to change one.',
    );
    return false;
  }
  const picked = await vscode.window.showQuickPick(
    targets.map((target) => ({
      label: sandboxLabel(target.sandbox),
      description: target.sandbox.hostname,
      target,
    })),
    { title: 'Add a WebDAV key — for which sandbox?', matchOnDescription: true },
  );
  return picked === undefined ? false : setKey(picked.target, session, tools);
}

export async function removeKey(
  target: SignInTarget,
  session: Ready,
  tools: SignInTools,
): Promise<boolean> {
  const name = sandboxLabel(target.sandbox);
  const confirmed = await vscode.window.showWarningMessage(
    `Forget the WebDAV key for ${name}?`,
    {
      modal: true,
      detail:
        'Business Manager will not show it again, so you would need to make a new one. ' +
        'This does not switch the key off there.',
    },
    'Forget',
  );
  if (confirmed !== 'Forget') {
    return false;
  }
  await forgetKey(tools.secrets, target.account);
  await offerReplacement(`Forgot the WebDAV key for ${name}.`, [target], session, tools);
  return true;
}

/**
 * After forgetting what the sandbox in use signs in with, offer to put something in its place.
 *
 * `dw.json` still holds the old value, and nothing else would ask: the question normally comes
 * with a switch, and the developer is already there.
 */
export async function offerReplacement(
  headline: string,
  cleared: SignInTarget[],
  session: Ready,
  tools: SignInTools,
): Promise<void> {
  const active = cleared.find((target) => target.sandbox.hostname === session.hostname);
  if (active === undefined) {
    void vscode.window.showInformationMessage(headline);
    return;
  }
  const choice = await vscode.window.showInformationMessage(
    `${headline} dw.json still has the old one, so uploads to ${sandboxLabel(active.sandbox)} ` +
      'keep using it until you choose another.',
    'Choose now',
    'Later',
  );
  if (choice === 'Choose now') {
    await addSignIn(active, session, tools);
  }
}

/** Forget whatever the given sandbox signs in with. */
export async function forgetSignIn(
  target: SignInTarget,
  session: Ready,
  tools: SignInTools,
): Promise<boolean> {
  const current = await signInFor(tools.secrets, target.account);
  if (current === undefined) {
    void vscode.window.showInformationMessage('Nothing is stored for this sandbox.');
    return false;
  }
  if (current.kind === 'key') {
    return removeKey(target, session, tools);
  }
  await tools.secrets.delete(target.account);
  await offerReplacement(
    `Forgot the stored password for ${sandboxLabel(target.sandbox)}.`,
    [target],
    session,
    tools,
  );
  return true;
}
