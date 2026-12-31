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
  loadSandboxes,
  logsUrl,
  sandboxLabel,
  shortenHostname,
  projectSandboxListPath,
  setSharedStorefronts,
  storefrontAddress,
  storefrontLabel,
  updateSandbox,
  type Storefront,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';
import type { ProphetUploads } from './prophet';
import type { SecretStorageCredentialStore } from './secret-storage';
import { listFileFor } from './list-files';
import { removeSandboxEntry } from './remove-sandbox';
import { runAddSandbox } from './add-sandbox';
import {
  describeStorefront,
  manageStorefronts,
  promptForAliases,
  promptForStorefront,
} from './storefronts';
import { type Session, configuredUserListPath } from './session';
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
    session.username;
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
 * The site list is the project's and is the same on every sandbox; only the address it
 * resolves to is this instance's business, and `storefrontAddress` answers that — this
 * sandbox's alias for the site when it has one, the standard path otherwise.
 *
 * @returns true when a list file changed, so the caller refreshes.
 */
export async function openStorefrontFor(
  sandbox: Sandbox,
  session: Session & { kind: 'ready' },
): Promise<boolean> {
  const sites = session.sites;

  if (sites.length === 0) {
    const added = await promptForStorefront(sites);
    if (added === undefined) {
      return false;
    }
    // Saved without a confirmation. Choosing to add one *is* the answer to "keep this?".
    const saved = saveSites(session, [added]);
    await openSite(sandbox, added);
    return saved;
  }

  if (sites.length === 1) {
    await openSite(sandbox, sites[0] as Storefront);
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
        // Which ones this box answers for somewhere else is the only per-sandbox fact here.
        detail: sandbox.aliases?.[storefront.site] ?? undefined,
        storefront,
      };
    }),
    {
      label: '$(add) Add a site…',
      detail: 'A site id from Business Manager — the same on every sandbox',
    },
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title: `${sandboxLabel(sandbox)} — which site?`,
    matchOnDescription: true,
  });
  if (picked === undefined) {
    return false;
  }

  if (picked.storefront !== undefined) {
    await openSite(sandbox, picked.storefront);
    return false;
  }

  const added = await promptForStorefront(sites);
  if (added === undefined) {
    return false;
  }

  const saved = saveSites(session, [...sites, added]);
  await openSite(sandbox, added);
  return saved;
}

/**
 * Set the alias this sandbox answers on for one site.
 *
 * @returns true when the entry changed.
 */
export async function setAliasFor(
  sandbox: Sandbox,
  session: Session & { kind: 'ready' },
): Promise<boolean> {
  const aliases = await promptForAliases(sandbox, session.sites);
  if (aliases === undefined) {
    return false;
  }
  if (aliases === 'needs-site') {
    // The dead end this replaces told you to go and do something else, with no way to do it.
    return manageSharedStorefronts(session);
  }

  const count = Object.keys(aliases).length;
  try {
    const changed = updateSandbox(listFileFor(sandbox, session), sandbox.id, {
      aliases: count === 0 ? null : aliases,
    });
    if (changed) {
      vscode.window.setStatusBarMessage(
        count === 0
          ? `$(check) ${sandboxLabel(sandbox)} uses the standard address for every site`
          : `$(check) ${count === 1 ? '1 alias' : `${count} aliases`} saved on ${sandboxLabel(
              sandbox,
            )}`,
        4000,
      );
    }
    return changed;
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not save the alias: ${(error as Error).message}`);
    return false;
  }
}

/**
 * Write the project's site list.
 *
 * Goes to the file the list was read from, never to a file chosen from a sandbox row: the
 * sites are the list's, not any one entry's.
 *
 * @returns true when the file changed.
 */
function saveSites(session: Session & { kind: 'ready' }, sites: Storefront[]): boolean {
  try {
    setSharedStorefronts(sharedListFile(session), sites);
    return true;
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not save the storefront: ${(error as Error).message}`);
    return false;
  }
}

/**
 * The file the site list lives in.
 *
 * Where it was read from, when there is one. Otherwise the list the sandboxes themselves are
 * in, preferring the committed one — a shared thing belongs in the shared file.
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

/** Open one storefront at whatever address this sandbox answers on for it. */
async function openSite(sandbox: Sandbox, storefront: Storefront): Promise<void> {
  try {
    await vscode.env.openExternal(vscode.Uri.parse(storefrontAddress(sandbox, storefront)));
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not open the storefront: ${(error as Error).message}`);
  }
}

async function forgetPassword(
  sandbox: Sandbox,
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
  uploads: ProphetUploads,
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
    uploads,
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
  if (session.sites.length === 0) {
    return 'Ask which site, and remember it for every sandbox';
  }
  const aliased = session.sites.filter(
    (storefront) => sandbox.aliases?.[storefront.site] !== undefined,
  ).length;
  const sites = session.sites.length === 1 ? '1 site' : `${session.sites.length} sites`;
  return aliased === 0 ? sites : `${sites} · ${aliased} with an alias here`;
}

export async function showSandboxActions(
  sandbox: Sandbox,
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
  uploads: ProphetUploads,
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
      label: '$(link) Storefront aliases…',
      detail:
        sandbox.aliases === undefined
          ? 'The URL this sandbox answers on for one of your sites'
          : `${Object.keys(sandbox.aliases).length} set`,
      run: () => setAliasFor(sandbox, session),
    },
    {
      label: '$(folder-opened) Open logs',
      detail: 'The WebDAV log directory for this instance',
      run: () => openLogs(sandbox),
    },
    {
      label: '$(circle-slash) Forget stored password',
      detail: 'You will be asked for it the next time you switch here',
      run: () => forgetPassword(sandbox, session, secrets, uploads),
    },
    {
      label: '$(trash) Remove from list',
      detail: 'Removes the entry only — the instance is untouched',
      run: () => removeSandboxEntry(sandbox, session, secrets),
    },
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title: `${sandboxLabel(sandbox)} — ${shortenHostname(sandbox.hostname)}`,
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

  // Loops until the user leaves. Closing after one action meant building a three-site list
  // cost three trips through the status bar.
  let changed = false;
  for (;;) {
    const current = changed ? readSites(session) : session.sites;
    const result = await manageStorefronts(current, (site) =>
      session.sandboxes
        .filter((sandbox) => sandbox.aliases?.[site] !== undefined)
        .map((sandbox) => sandboxLabel(sandbox)),
    );
    if (result === undefined) {
      return changed;
    }

    if (result.kind === 'add') {
      if (!saveSites(session, [...current, result.storefront])) {
        return changed;
      }
      vscode.window.setStatusBarMessage(
        `$(check) Added ${storefrontLabel(result.storefront)} for every sandbox`,
        4000,
      );
    } else {
      if (!saveSites(session, result.sites)) {
        return changed;
      }
      vscode.window.setStatusBarMessage(
        `$(check) Removed ${storefrontLabel(result.removed)} from every sandbox`,
        4000,
      );
    }
    changed = true;
  }
}

/**
 * Re-read the site list mid-loop.
 *
 * The session is a snapshot taken when the command started, so the screen would otherwise
 * show the list as it was before the last add.
 */
function readSites(session: Session & { kind: 'ready' }): Storefront[] {
  return loadSandboxes({
    projectDir: session.projectDir,
    ...(configuredUserListPath() === undefined
      ? {}
      : { userListPath: configuredUserListPath() as string }),
  }).sites;
}
