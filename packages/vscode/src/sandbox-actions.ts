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
  sandboxLabel,
  projectSandboxListPath,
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
import { runAddSandbox } from './add-sandbox';
import {
  describeStorefront,
  manageStorefronts,
  promptForStorefront,
  type AddedStorefront,
} from './storefronts';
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
export async function openStorefrontFor(
  sandbox: Sandbox,
  session: Session & { kind: 'ready' },
): Promise<boolean> {
  const sites = storefrontsFor(sandbox, session.sites);

  if (sites.length === 0) {
    const added = await promptForStorefront({ screen: 'row', sandbox, existing: sites });
    if (added === undefined) {
      return false;
    }
    // Saved without a confirmation. Choosing to add one *is* the answer to "keep this?", and
    // the toast that used to ask sat in the corner where it was ignored anyway.
    const saved = saveStorefrontTo(added, session);
    await openSite(sandbox, added.storefront, session);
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

  const added = await promptForStorefront({ screen: 'row', sandbox, existing: sites });
  if (added === undefined) {
    return false;
  }
  if (sites.some((existing) => existing.site === added.storefront.site)) {
    void vscode.window.showInformationMessage('That storefront is already on this list.');
    return false;
  }

  const saved = saveStorefrontTo(added, session);
  await openSite(sandbox, added.storefront, session);
  return saved;
}

/**
 * Store a newly added storefront where the prompt said it would go.
 *
 * One writer for all three screens. Each used to decide the destination for itself, so two of
 * them contradicted the text the user had just read: adding a site id from the pencil said
 * "saved for every sandbox" and wrote it to one entry, and adding a URL from the shared
 * screen said the same and put one instance's domain on every row.
 *
 * The shared list is written to the file it was *read* from, not to a file chosen from a
 * sandbox row — otherwise a personal entry's row wrote the team's storefronts into the
 * personal file, where the project list then shadowed them forever, and a project entry's row
 * copied personal storefronts into the committed file for everyone to pull.
 *
 * @returns true when a file changed.
 */
function saveStorefrontTo(
  added: AddedStorefront,
  session: Session & { kind: 'ready' },
): boolean {
  try {
    if (added.target.kind === 'sandbox') {
      const sandbox = added.target.sandbox;
      return updateSandbox(listFileFor(sandbox, session), sandbox.id, {
        sites: [...(sandbox.sites ?? []), added.storefront],
      });
    }
    setSharedStorefronts(sharedListFile(session), [...session.sites, added.storefront]);
    return true;
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not save the storefront: ${(error as Error).message}`);
    return false;
  }
}

/**
 * The file the shared storefronts live in.
 *
 * Where they were read from, when there are any. Otherwise the list the sandboxes themselves
 * are in, preferring the committed one — a shared thing belongs in the shared file.
 */
function sharedListFile(session: Session & { kind: 'ready' }): string {
  if (session.sitesFile !== undefined) {
    return session.sitesFile;
  }
  const anchor =
    session.sandboxes.find((sandbox) => sandbox.source === 'project') ?? session.sandboxes[0];
  return anchor === undefined
    ? projectSandboxListPath(session.projectDir)
    : listFileFor(anchor, session);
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
      label: '$(tools) Open Business Manager',
      detail: `Open ${sandbox.hostname} in your browser`,
      run: () => openBusinessManager(sandbox),
    },
    {
      label: '$(browser) Open storefront',
      detail: storefrontDetail(sandbox, session),
      run: () => openStorefrontFor(sandbox, session),
    },
    {
      label: '$(folder-opened) Open logs',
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
    title: `${sandboxLabel(sandbox)} — ${sandbox.hostname}`,
    placeHolder: 'What would you like to do?',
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
  // Checked before asking anything. It used to walk three prompts and then refuse, which
  // discards the work at the one moment the user has committed to it.
  if (session.sandboxes.length === 0) {
    const choice = await vscode.window.showInformationMessage(
      'Storefronts are stored alongside your sandbox list, so there has to be a sandbox first.',
      'Add a sandbox…',
    );
    if (choice === 'Add a sandbox…') {
      await runAddSandbox(session);
      // Always a refresh: the add flow reports its own outcome, and the list may now differ.
      return true;
    }
    return false;
  }

  const result = await manageStorefronts(
    { sites: session.sites, shared: session.sites },
    { screen: 'shared', sandboxes: session.sandboxes, existing: session.sites },
  );
  if (result === undefined || result.kind === 'clear') {
    return false;
  }

  if (result.kind === 'add') {
    const saved = saveStorefrontTo(result.added, session);
    if (saved) {
      vscode.window.setStatusBarMessage(
        `$(check) Added ${storefrontLabel(result.added.storefront)}${
          result.added.target.kind === 'shared'
            ? ''
            : ` to ${sandboxLabel(result.added.target.sandbox)}`
        }`,
        4000,
      );
    }
    return saved;
  }

  try {
    setSharedStorefronts(sharedListFile(session), result.sites);
    vscode.window.setStatusBarMessage('$(check) Updated the shared storefronts', 4000);
    return true;
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not save the storefront: ${(error as Error).message}`);
    return false;
  }
}
