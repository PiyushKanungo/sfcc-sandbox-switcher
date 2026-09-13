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
  logsUrl,
  sandboxLabel,
  storefrontUrl,
  updateSandbox,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';
import type { SecretStorageCredentialStore } from './secret-storage';
import { listFileFor } from './list-files';
import { removeSandboxEntry } from './remove-sandbox';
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
 * Open a storefront, asking which one when the instance hosts several.
 *
 * Unlike Business Manager and the logs, this needs something the hostname cannot supply. An
 * instance hosts as many sites as the project defines, and their ids are only knowable through
 * an authenticated API call this tool does not make — so the first time, it asks, and offers
 * to remember the answer.
 *
 * @returns true when the sandbox entry changed, so the caller refreshes.
 */
async function openStorefront(
  sandbox: Sandbox,
  session: Session & { kind: 'ready' },
): Promise<boolean> {
  const sites = sandbox.sites ?? [];

  if (sites.length === 1) {
    return openSite(sandbox, sites[0] as string, session, false);
  }

  if (sites.length > 1) {
    const picked = await vscode.window.showQuickPick(
      sites.map((site) => ({
        label: site.startsWith('http') ? site : site,
        description: site.startsWith('http') ? 'alias' : 'site id',
        site,
      })),
      { title: `${sandboxLabel(sandbox)} — which storefront?` },
    );
    return picked === undefined ? false : openSite(sandbox, picked.site, session, false);
  }

  const entered = await vscode.window.showInputBox({
    title: `Storefront for ${sandboxLabel(sandbox)}`,
    prompt:
      'A Business Manager site id such as "RefArch", or a full URL if this site is reached ' +
      'through an alias.',
    placeHolder: 'RefArch',
    validateInput: (value) => {
      if (value.trim() === '') {
        return 'Enter a site id or a URL.';
      }
      try {
        storefrontUrl(sandbox.hostname, value);
        return undefined;
      } catch (error) {
        // Safe to surface: the message never quotes the value (R13).
        return (error as Error).message;
      }
    },
  });
  if (entered === undefined) {
    return false;
  }

  return openSite(sandbox, entered.trim(), session, true);
}

/** Open one storefront, optionally offering to remember it on the sandbox entry. */
async function openSite(
  sandbox: Sandbox,
  site: string,
  session: Session & { kind: 'ready' },
  offerToSave: boolean,
): Promise<boolean> {
  try {
    await vscode.env.openExternal(vscode.Uri.parse(storefrontUrl(sandbox.hostname, site)));
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not open the storefront: ${(error as Error).message}`);
    return false;
  }

  if (!offerToSave) {
    return false;
  }

  const choice = await vscode.window.showInformationMessage(
    `Remember this storefront for ${sandboxLabel(sandbox)}?`,
    'Save it',
    'Not now',
  );
  if (choice !== 'Save it') {
    return false;
  }

  try {
    updateSandbox(listFileFor(sandbox, session), sandbox.id, {
      sites: [...(sandbox.sites ?? []), site],
    });
    return true;
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not save the storefront: ${(error as Error).message}`);
    return false;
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
  );
  return false;
}

/**
 * Show the actions for one sandbox.
 *
 * @returns whether anything changed, so the caller knows to refresh.
 */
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
      detail:
        sandbox.sites === undefined
          ? 'Ask which site, and offer to remember it'
          : sandbox.sites.join(' · '),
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
