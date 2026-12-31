/**
 * Bringing in sandboxes that are already written in `dw.json`.
 *
 * A developer who uses Salesforce's tools may have every sandbox in the file's `configs` list
 * already. Asking them to type each one in again would be daft, and doing it for them without
 * asking would copy passwords around unannounced. So it is offered, once per project.
 *
 * Entries go to the *personal* list. The project list is committed to git, and nobody who
 * accepted an import agreed to that.
 */

import {
  type ConfigEntry,
  addSandbox,
  credentialAccount,
  readConfigEntries,
  removeConfigPasswords,
  shortenHostname,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { personalListPath } from './list-files';
import type { SecretStorageCredentialStore } from './secret-storage';
import type { Session } from './session';
import { forgetKey, signInFor } from './sign-ins';

type Ready = Session & { kind: 'ready' };

/** Sandboxes in `dw.json` that are in no list yet, one per address. */
export function unknownEntries(session: Ready): ConfigEntry[] {
  const known = new Set(session.sandboxes.map((sandbox) => sandbox.hostname));
  return readConfigEntries(session.dwJson).filter((entry) => {
    if (known.has(entry.hostname)) {
      return false;
    }
    known.add(entry.hostname);
    return true;
  });
}

/**
 * Offer the import once per project, remembered across restarts.
 *
 * @returns whether it asked, so that nothing else asks at the same time.
 */
export function offerImport(session: Session, memory: vscode.Memento | undefined): boolean {
  // Two tools on different sandboxes is the more urgent thing to say, and one message at a
  // time is what gets read.
  if (session.kind !== 'ready' || memory === undefined || session.salesforce !== undefined) {
    return false;
  }
  const count = unknownEntries(session).length;
  const key = `importOffered:${session.file}`;
  if (count === 0 || memory.get<boolean>(key) === true) {
    return false;
  }
  void memory.update(key, true);

  void vscode.window
    .showInformationMessage(
      count === 1
        ? 'dw.json has 1 sandbox that is not in your list yet.'
        : `dw.json has ${count} sandboxes that are not in your list yet.`,
      'Choose which to add',
    )
    .then((choice) => {
      if (choice === 'Choose which to add') {
        void vscode.commands.executeCommand('sfccSandboxSwitcher.importSandboxes');
      }
    });
  return true;
}

/** Turn a name into a valid, unused id. */
function idFor(entry: ConfigEntry, taken: Set<string>): string {
  const wanted = (entry.name ?? shortenHostname(entry.hostname))
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const base = wanted === '' ? shortenHostname(entry.hostname) : wanted;
  let id = base;
  for (let suffix = 2; taken.has(id); suffix += 1) {
    id = `${base}-${suffix}`;
  }
  taken.add(id);
  return id;
}

/** Run the import. @returns true when anything was added. */
export async function importSandboxes(
  session: Ready,
  secrets: SecretStorageCredentialStore,
): Promise<boolean> {
  const entries = unknownEntries(session);
  if (entries.length === 0) {
    void vscode.window.showInformationMessage(
      'dw.json has no sandboxes that are missing from your list.',
    );
    return false;
  }

  const picked = await vscode.window.showQuickPick(
    entries.map((entry) => ({
      label: entry.name ?? shortenHostname(entry.hostname),
      description: entry.hostname,
      ...(entry.guarded
        ? { detail: '$(shield) Will ask before switching, because it has safety settings' }
        : {}),
      picked: true,
      entry,
    })),
    {
      title: 'Add sandboxes from dw.json to your personal list',
      placeHolder: 'Passwords are kept in your operating system keychain, not in the list',
      canPickMany: true,
      ignoreFocusOut: true,
    },
  );
  if (picked === undefined || picked.length === 0) {
    return false;
  }

  const file = personalListPath();
  const taken = new Set(session.sandboxes.map((sandbox) => sandbox.id));
  const chosen = picked.map((item) => item.entry);
  for (const entry of chosen) {
    const id = idFor(entry, taken);
    // No code version: `dw.json` holds it, and stays the place that decides.
    addSandbox(file, {
      id,
      hostname: entry.hostname,
      ...(entry.name === undefined || entry.name === id ? {} : { label: entry.name }),
      ...(entry.username === undefined ? {} : { username: entry.username }),
      ...(entry.webdavHostname === undefined ? {} : { webdavHostname: entry.webdavHostname }),
      ...(entry.guarded ? { protected: true } : {}),
    });
  }

  const safe = await storePasswords(chosen, secrets);
  void vscode.window.showInformationMessage(
    chosen.length === 1
      ? 'Added 1 sandbox to your personal list.'
      : `Added ${chosen.length} sandboxes to your personal list.`,
  );
  await offerToRemovePlaintext(session, safe);
  return true;
}

/**
 * Copy passwords to the keychain.
 *
 * @returns the entries whose exact password is now stored there.
 */
async function storePasswords(
  entries: ConfigEntry[],
  secrets: SecretStorageCredentialStore,
): Promise<ConfigEntry[]> {
  const safe: ConfigEntry[] = [];
  const conflicts: Array<{ entry: ConfigEntry; account: string; password: string }> = [];

  for (const entry of entries) {
    if (entry.username === undefined || entry.password === undefined) {
      continue;
    }
    const account = credentialAccount(entry.username, entry.hostname);
    const stored = (await signInFor(secrets, account))?.value;
    if (stored !== undefined && stored !== entry.password) {
      conflicts.push({ entry, account, password: entry.password });
      continue;
    }
    if (stored === undefined) {
      await secrets.set(account, entry.password);
    }
    safe.push(entry);
  }

  if (conflicts.length > 0) {
    const names = conflicts.map(({ entry }) => entry.name ?? shortenHostname(entry.hostname));
    const choice = await vscode.window.showWarningMessage(
      `A different password is already stored for ${names.join(', ')}.`,
      { modal: true, detail: 'Which one should be used from now on?' },
      'Keep the stored one',
      'Use the one in dw.json',
    );
    if (choice === 'Use the one in dw.json') {
      for (const { entry, account, password } of conflicts) {
        // Cleared, or a key kept here would go on winning over the one just chosen.
        await forgetKey(secrets, account);
        await secrets.set(account, password);
        safe.push(entry);
      }
    }
  }
  return safe;
}

/**
 * Offer to take the plaintext copies out of `dw.json`.
 *
 * Asked separately, because it has a cost the import does not: Salesforce's tools read those
 * passwords, and will need another way to sign in. Limited to passwords known to be in the
 * keychain, so this can never delete the only copy.
 */
async function offerToRemovePlaintext(session: Ready, safe: ConfigEntry[]): Promise<void> {
  const removable = safe
    .map((entry) => entry.hostname)
    .filter(
      (hostname) =>
        hostname !== session.hostname && hostname !== session.salesforce?.hostname,
    );
  if (removable.length === 0) {
    return;
  }

  const remove = 'Remove them';
  const choice = await vscode.window.showInformationMessage(
    `dw.json still holds ${removable.length === 1 ? 'a password' : `${removable.length} passwords`} ` +
      'in plain text for sandboxes you are not using. They are in your keychain now. If you ' +
      "remove them, Salesforce's tools will need another way to sign in to those sandboxes.",
    remove,
    'Leave them',
  );
  if (choice === remove) {
    removeConfigPasswords(session.file, removable);
    vscode.window.setStatusBarMessage('$(check) Removed from dw.json', 4000);
  }
}
