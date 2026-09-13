/**
 * The overflow menu on a sandbox row.
 *
 * Most of what this extension can do was reachable only from the command palette, which is a
 * fine place for a power user and an invisible one for everybody else — a developer handed
 * this extension by a colleague has no reason to suspect five of its eight commands exist.
 *
 * These are the actions that apply to *one* sandbox, so they belong to the row rather than to
 * a menu somewhere else. Password rotation deliberately lives elsewhere: it usually covers
 * several instances at once, and putting it here would suggest otherwise.
 */

import {
  type Sandbox,
  businessManagerUrl,
  credentialAccount,
  isOwnStorefront,
  logsUrl,
  isStorefrontUrl,
  sandboxLabel,
  setSharedStorefronts,
  storefrontLabel,
  storefrontUrl,
  storefrontsFor,
  updateSandbox,
  type Storefront,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';
import type { SecretStorageCredentialStore } from './secret-storage';
import { listFileFor } from './list-files';
import { removeSandboxEntry } from './remove-sandbox';
import { describeStorefront, manageStorefronts, promptForStorefront } from './storefronts';
import type { Session } from './session';
import { offerToReplaceActivePassword } from './update-password';

/** What the caller should do afterwards. */
export interface ActionOutcome {
  /** The list or dw.json changed, so the session needs re-reading. */
  changed: boolean;
}

interface ActionItem extends vscode.QuickPickItem {
  run: () => Promise<boolean>;
}

/** The username a credential for this sandbox would be filed under, if there is one. */
function usernameFor(
  sandbox: Sandbox,
  session: Session & { kind: 'ready' },
): string | undefined {
  const username =
    sandbox.username ??
    (typeof session.dwJson.username === 'string' ? session.dwJson.username : undefined);
  return username === undefined || username === '' ? undefined : username;
}

async function openBusinessManager(sandbox: Sandbox): Promise<boolean> {
  await vscode.env.openExternal(vscode.Uri.parse(businessManagerUrl(sandbox.hostname)));
  return false;
}

async function openLogs(sandbox: Sandbox): Promise<boolean> {
  await vscode.env.openExternal(vscode.Uri.parse(logsUrl(sandbox.hostname)));
  return false;
}

/**
 * Open a storefront, asking which one when the project has several.
 *
 * Unlike Business Manager and the logs, this needs something the hostname cannot supply: an
 * instance hosts as many sites as the project defines, and their ids are only knowable
 * through an authenticated API call this tool does not make. So the first time, it asks —
 * once, for the whole list, because a project's sites do not change with the box it is
 * deployed to.
 *
 * @returns true when a list file changed, so the caller refreshes.
 */
async function openStorefront(
  sandbox: Sandbox,
  session: Session & { kind: 'ready' },
): Promise<boolean> {
  const sites = storefrontsFor(sandbox, session.sites);

  if (sites.length === 0) {
    const added = await promptForStorefront(sandbox);
    if (added === undefined) {
      return false;
    }
    // Saved without a confirmation. Choosing to add one *is* the answer to "keep this?", and
    // the toast that used to ask sat in the corner where it was ignored anyway.
    const saved = saveAddedStorefront(sandbox, added, session);
    await openSite(sandbox, added, session);
    return saved;
  }

  if (sites.length === 1) {
    await openSite(sandbox, sites[0] as Storefront, session);
    return false;
  }

  interface StorefrontItem extends vscode.QuickPickItem {
    /** Absent on the row that adds a new one. */
    storefront?: Storefront;
  }

  const items: StorefrontItem[] = [
    ...sites.map((storefront) => {
      const described = describeStorefront(storefront);
      return {
        ...described,
        // Which are this instance's own matters here: an alias goes somewhere the shared
        // site ids do not, so the row says whose it is.
        description: isOwnStorefront(sandbox, storefront)
          ? `${described.description} · this sandbox`
          : described.description,
        storefront,
      };
    }),
    // The same place the sandbox picker keeps its own "Add…": at the bottom of the list you
    // are already looking at, rather than behind a menu you have to know about.
    {
      label: '$(add) Add a storefront…',
      detail:
        sandbox.sites === undefined
          ? 'Available on every sandbox in your list'
          : `Adds to ${sandboxLabel(sandbox)} only`,
    },
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title: `${sandboxLabel(sandbox)} — which storefront?`,
  });
  if (picked === undefined) {
    return false;
  }

  if (picked.storefront !== undefined) {
    await openSite(sandbox, picked.storefront, session);
    return false;
  }

  const added = await promptForStorefront(sandbox);
  if (added === undefined) {
    return false;
  }
  if (sites.some((existing) => existing.site === added.site)) {
    void vscode.window.showInformationMessage('That storefront is already on this list.');
    return false;
  }

  const saved = saveAddedStorefront(sandbox, added, session);
  await openSite(sandbox, added, session);
  return saved;
}

/**
 * Store a newly added storefront, in the place its kind belongs.
 *
 * A site id goes to the shared list: it means the same thing on every instance, and the whole
 * point of sharing them is that you answer once. A URL goes to this sandbox alone, because a
 * domain resolves to one host — putting `shop.example.com` on the shared list would make the
 * `qa` row open production, which is exactly the kind of quiet wrong-instance mistake this
 * extension exists to prevent.
 *
 * @returns true when a file changed.
 */
function saveAddedStorefront(
  sandbox: Sandbox,
  added: Storefront,
  session: Session & { kind: 'ready' },
): boolean {
  const file = listFileFor(sandbox, session);
  try {
    if (isStorefrontUrl(added.site)) {
      return updateSandbox(file, sandbox.id, { sites: [...(sandbox.sites ?? []), added] });
    }
    setSharedStorefronts(file, [...session.sites, added]);
    return true;
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not save the storefront: ${(error as Error).message}`);
    return false;
  }
}

/** Open one storefront. */
async function openSite(
  sandbox: Sandbox,
  storefront: Storefront,
  _session: Session & { kind: 'ready' },
): Promise<void> {
  try {
    await vscode.env.openExternal(vscode.Uri.parse(storefrontUrl(sandbox.hostname, storefront.site)));
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not open the storefront: ${(error as Error).message}`);
  }
}

async function forgetPassword(
  sandbox: Sandbox,
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
): Promise<boolean> {
  const username = usernameFor(sandbox, session);
  if (username === undefined) {
    void vscode.window.showInformationMessage(
      'No username is configured for this sandbox, so there is no stored password to forget.',
    );
    return false;
  }

  const account = credentialAccount(username, sandbox.hostname);
  if ((await secrets.get(account)) === undefined) {
    void vscode.window.showInformationMessage('No password is stored for this sandbox.');
    return false;
  }

  await secrets.delete(account);

  // Same rule as everywhere else: if this is the instance in use, a switch cannot collect the
  // replacement, so it is offered directly.
  await offerToReplaceActivePassword(
    session,
    secrets,
    `Forgot the stored password for ${sandboxLabel(sandbox)}.`,
    [sandbox.hostname],
  );
  return false;
}

/**
 * Show the actions for one sandbox.
 *
 * @returns whether anything changed, so the caller knows to refresh.
 */
/** What the "Open storefront" row says it will do, before you commit to it. */
function storefrontDetail(sandbox: Sandbox, session: Session & { kind: 'ready' }): string {
  const sites = storefrontsFor(sandbox, session.sites);
  return sites.length === 0
    ? 'Ask which site, and remember it for every sandbox'
    : sites.map((storefront) => storefrontLabel(storefront)).join(' · ');
}

export async function showSandboxActions(
  sandbox: Sandbox,
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
): Promise<ActionOutcome> {
  const items: ActionItem[] = [
    {
      label: '$(globe) Open Business Manager',
      detail: `Open ${sandbox.hostname} in your browser`,
      run: () => openBusinessManager(sandbox),
    },
    {
      label: '$(browser) Open storefront',
      detail: storefrontDetail(sandbox, session),
      run: () => openStorefront(sandbox, session),
    },
    {
      label: '$(output) Open logs',
      detail: 'The WebDAV log directory for this instance',
      run: () => openLogs(sandbox),
    },
    {
      label: '$(circle-slash) Forget stored password',
      detail: 'You will be asked for it the next time you switch here',
      run: () => forgetPassword(sandbox, session, secrets),
    },
    {
      label: '$(trash) Remove from list',
      detail: 'Removes the entry only — the instance is untouched',
      run: () => removeSandboxEntry(sandbox, session, secrets),
    },
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title: sandboxLabel(sandbox),
    placeHolder: sandbox.hostname,
  });
  if (picked === undefined) {
    return { changed: false };
  }

  return { changed: await picked.run() };
}

/**
 * Manage the storefronts every sandbox in the list can open.
 *
 * Reached from the picker rather than from a row, because it is not about one sandbox. Where
 * it is written follows the entries themselves: a project list when that is where the
 * sandboxes live, a personal one otherwise — the same rule every other edit uses.
 *
 * @returns true when a list file changed.
 */
export async function manageSharedStorefronts(
  session: Session & { kind: 'ready' },
): Promise<boolean> {
  const updated = await manageStorefronts({ sites: session.sites, shared: session.sites });
  if (updated === undefined || updated === null) {
    return false;
  }

  // Any entry will do — `listFileFor` only asks which list an entry belongs to, and the
  // shared storefronts belong to that same file.
  const anchor = session.sandboxes[0];
  if (anchor === undefined) {
    void vscode.window.showInformationMessage(
      'Add a sandbox first — storefronts are stored alongside your sandbox list.',
    );
    return false;
  }

  try {
    setSharedStorefronts(listFileFor(anchor, session), updated);
    return true;
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not save the storefront: ${(error as Error).message}`);
    return false;
  }
}
