/**
 * Collecting and managing the storefronts on a sandbox.
 *
 * A site id and a full URL are different things, so the user is asked which they are entering
 * rather than left to guess what a single box wants. That differs from how hostnames are
 * handled deliberately: `abcd-001` and `abcd-001.dx.commercecloud.salesforce.com` are two
 * spellings of one idea, so inferring is helpful there. `RefArch` and `https://shop.example.com`
 * are not — one is a name inside Business Manager, the other is a domain — and inferring which
 * you meant only hides the question.
 *
 * Asking first also makes the prompt and its validation specific: "letters, digits, dash and
 * underscore" or "must begin with https://", instead of one message covering both and
 * therefore describing neither.
 */

import { type Sandbox, isStorefrontUrl, sandboxLabel, storefrontUrl } from '@dw-json-manager/core';
import * as vscode from 'vscode';

/** What kind of storefront reference the user is entering. */
type StorefrontKind = 'id' | 'url';

interface KindItem extends vscode.QuickPickItem {
  /** Named `choice` because `kind` on a QuickPickItem means something else entirely. */
  choice: StorefrontKind;
}

/**
 * Ask for one storefront: first which kind, then the value.
 *
 * @returns the site id or URL, or undefined if the user backed out of either step.
 */
export async function promptForStorefront(sandbox: Sandbox): Promise<string | undefined> {
  const items: KindItem[] = [
    {
      label: '$(tag) Site id',
      description: 'RefArch',
      detail: `Builds the standard storefront address on ${sandbox.hostname}`,
      choice: 'id',
    },
    {
      label: '$(link) Full URL',
      description: 'https://shop.example.com',
      detail: 'For a site reached through its own domain — opened exactly as entered',
      choice: 'url',
    },
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title: `Storefront for ${sandboxLabel(sandbox)} — which are you entering?`,
  });
  if (picked === undefined) {
    return undefined;
  }

  const entered =
    picked.choice === 'id'
      ? await vscode.window.showInputBox({
          title: `Storefront for ${sandboxLabel(sandbox)} — site id`,
          prompt: 'The site id as it appears in Business Manager.',
          placeHolder: 'RefArch',
          validateInput: (value) => {
            if (value.trim() === '') {
              return 'Enter a site id.';
            }
            if (isStorefrontUrl(value)) {
              return 'That looks like a URL. Go back and choose "Full URL" instead.';
            }
            // The message never quotes the value: this field takes free text (R13).
            return /^[A-Za-z0-9_-]+$/.test(value.trim())
              ? undefined
              : 'A site id may only contain letters, digits, dash and underscore.';
          },
        })
      : await vscode.window.showInputBox({
          title: `Storefront for ${sandboxLabel(sandbox)} — URL`,
          prompt: 'The full address, including https://.',
          placeHolder: 'https://shop.example.com',
          validateInput: (value) => {
            if (value.trim() === '') {
              return 'Enter the storefront URL.';
            }
            return isStorefrontUrl(value)
              ? undefined
              : 'A storefront URL must begin with https:// or http://.';
          },
        });

  if (entered === undefined) {
    return undefined;
  }

  const site = entered.trim();

  // The builder is the final word; anything it rejects never reaches the list.
  try {
    storefrontUrl(sandbox.hostname, site);
  } catch (error) {
    void vscode.window.showErrorMessage((error as Error).message);
    return undefined;
  }

  return site;
}

/** Describe a stored storefront for a list row. */
export function describeStorefront(site: string): { label: string; description: string } {
  return { label: site, description: isStorefrontUrl(site) ? 'URL' : 'site id' };
}

interface ManageItem extends vscode.QuickPickItem {
  action: 'add' | 'remove';
  site?: string;
}

/**
 * Add or remove storefronts on a sandbox.
 *
 * @returns the new list, or undefined if nothing changed. An empty array means "clear it",
 *   which the caller turns into removing the field entirely.
 */
export async function manageStorefronts(sandbox: Sandbox): Promise<string[] | undefined> {
  const current = sandbox.sites ?? [];

  const items: ManageItem[] = [
    {
      label: '$(add) Add a storefront…',
      detail: 'A site id, or a URL for a site with its own domain',
      action: 'add',
    },
    ...current.map((site) => {
      const described = describeStorefront(site);
      return {
        label: `$(trash) Remove ${described.label}`,
        description: described.description,
        action: 'remove' as const,
        site,
      };
    }),
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title: `Storefronts for ${sandboxLabel(sandbox)}`,
    placeHolder: current.length === 0 ? 'None configured yet' : `${current.length} configured`,
  });
  if (picked === undefined) {
    return undefined;
  }

  if (picked.action === 'add') {
    const site = await promptForStorefront(sandbox);
    if (site === undefined) {
      return undefined;
    }
    if (current.includes(site)) {
      void vscode.window.showInformationMessage('That storefront is already on this sandbox.');
      return undefined;
    }
    return [...current, site];
  }

  return current.filter((site) => site !== picked.site);
}
