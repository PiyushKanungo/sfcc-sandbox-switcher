/**
 * Storefronts: the sites a project has, and where each sandbox answers for them.
 *
 * Two separate things, which is what makes this explainable in a sentence each.
 *
 * **A site is a project fact.** `RefArch` is `RefArch` wherever the project is deployed, so
 * the site list is declared once for the whole sandbox list and works on every entry
 * unchanged. Nothing about a site is per-sandbox, so there is no override to reason about and
 * no question about which list you are editing.
 *
 * **An address is an instance fact.** Most sandboxes answer on the standard `Sites-<id>-Site`
 * path built from their hostname and need nothing. One reached through a configured domain
 * does, and that is an alias — entered *against a site the project already has*, so it can
 * never name a site the list does not know about. Leave a sandbox's aliases empty and its
 * site ids resolve the ordinary way.
 *
 * This replaced a flow that asked "site id or full URL?" and then had to decide, differently
 * on three screens, whether the answer belonged to the project or to one box. Asking about a
 * site and asking about an address are two questions, and the earlier design made them one.
 */

import {
  type Sandbox,
  type Storefront,
  isStorefrontUrl,
  sandboxLabel,
  storefrontLabel,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';

/**
 * Ask for one site: its id, then an optional name.
 *
 * @param existing the sites already listed, so a duplicate is refused while it can still be
 *   corrected rather than after every question has been answered.
 * @returns the storefront, or undefined if the user backed out.
 */
export async function promptForStorefront(
  existing: readonly Storefront[],
): Promise<Storefront | undefined> {
  const site = await vscode.window.showInputBox({
    title: 'Add a storefront — site id',
    prompt: 'The site id as it appears in Business Manager. It applies to every sandbox.',
    placeHolder: 'RefArch',
    validateInput: (value) => {
      const trimmed = value.trim();
      if (trimmed === '') {
        return 'Enter a site id.';
      }
      if (isStorefrontUrl(trimmed)) {
        return 'Enter the site id, not an address. A sandbox reached through its own domain gets an alias instead.';
      }
      // The message never quotes the value: this field takes free text (R13).
      if (!/^[A-Za-z0-9_-]+$/.test(trimmed)) {
        return 'A site id may only contain letters, digits, dash and underscore.';
      }
      return existing.some((storefront) => storefront.site === trimmed)
        ? 'That site is already listed.'
        : undefined;
    },
  });
  if (site === undefined) {
    return undefined;
  }

  // Optional, and last, so leaving it blank costs one keystroke.
  const label = await vscode.window.showInputBox({
    title: 'Add a storefront — name it (optional)',
    prompt: 'What you call this storefront. Leave blank to show the site id.',
    placeHolder: 'US storefront',
  });
  if (label === undefined) {
    return undefined;
  }

  return label.trim() === '' ? { site: site.trim() } : { site: site.trim(), label: label.trim() };
}

/** Describe a stored storefront for a list row. */
export function describeStorefront(storefront: Storefront): {
  label: string;
  description: string;
} {
  return {
    label: storefrontLabel(storefront),
    // When a name is shown, the row still has to say which site it is.
    description: storefront.label === undefined ? 'site id' : storefront.site,
  };
}

interface ManageItem extends vscode.QuickPickItem {
  action: 'add' | 'remove';
  storefront?: Storefront;
}

/** What one turn of the storefront screen decided. */
export type ManageResult =
  | { kind: 'add'; storefront: Storefront }
  | { kind: 'set'; sites: Storefront[] };

/**
 * Add or remove the project's sites.
 *
 * @returns what to do, or undefined if the user backed out.
 */
export async function manageStorefronts(
  sites: readonly Storefront[],
): Promise<ManageResult | undefined> {
  const items: ManageItem[] = [
    {
      label: '$(add) Add a storefront…',
      detail: 'A site id from Business Manager — available on every sandbox',
      action: 'add',
    },
    ...sites.map((storefront) => {
      const described = describeStorefront(storefront);
      return {
        label: `$(trash) Remove ${described.label}`,
        description: described.description,
        action: 'remove' as const,
        storefront,
      };
    }),
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title: 'Storefronts — the sites every sandbox can open',
    placeHolder: sites.length === 0 ? 'None configured yet' : `${sites.length} configured`,
  });
  if (picked === undefined) {
    return undefined;
  }

  if (picked.action === 'add') {
    const storefront = await promptForStorefront(sites);
    return storefront === undefined ? undefined : { kind: 'add', storefront };
  }

  return {
    kind: 'set',
    sites: sites.filter((storefront) => storefront.site !== picked.storefront?.site),
  };
}

interface AliasItem extends vscode.QuickPickItem {
  site: string;
}

/**
 * Ask which site an alias is for, and what the address is.
 *
 * Always against a site the project already has, so the question is "where does this box
 * answer for RefArch?" rather than the much vaguer "what is this sandbox's URL?" — and an
 * alias can never name a site nothing else knows about.
 *
 * @returns the site and its address, or undefined if the user backed out. An empty address
 *   means "no alias for that site", which is how one is removed.
 */
export async function promptForAlias(
  sandbox: Sandbox,
  sites: readonly Storefront[],
  /** Overrides the title, so the add-sandbox chain can number this step like its siblings. */
  title?: string,
): Promise<{ site: string; address: string } | undefined> {
  if (sites.length === 0) {
    void vscode.window.showInformationMessage(
      'Add a storefront first — an alias is the address one sandbox answers on for a site.',
    );
    return undefined;
  }

  const current = sandbox.aliases ?? {};
  const items: AliasItem[] = sites.map((storefront) => ({
    label: storefrontLabel(storefront),
    description: current[storefront.site],
    detail:
      current[storefront.site] === undefined
        ? `Standard address on ${sandbox.hostname}`
        : 'Has an alias on this sandbox',
    site: storefront.site,
  }));

  // One site means one answer; asking which would be asking a question with no alternative.
  const picked =
    items.length === 1
      ? items[0]
      : await vscode.window.showQuickPick(items, {
          title: title ?? `Alias for ${sandboxLabel(sandbox)} — which site?`,
          placeHolder: 'An alias applies to this sandbox only',
        });
  if (picked === undefined) {
    return undefined;
  }

  const address = await vscode.window.showInputBox({
    title: title ?? `Alias for ${sandboxLabel(sandbox)} — ${picked.label}`,
    prompt: `The address this sandbox answers on for ${picked.site}. Leave blank to use the standard one.`,
    placeHolder: 'https://dev-shop.example.com',
    value: current[picked.site] ?? '',
    validateInput: (value) =>
      value.trim() === '' || isStorefrontUrl(value)
        ? undefined
        : 'An alias must be a full address beginning with https:// or http://.',
  });
  if (address === undefined) {
    return undefined;
  }

  return { site: picked.site, address: address.trim() };
}

/** Apply one alias answer to a sandbox's map, removing the entry when the address is blank. */
export function withAlias(
  aliases: Record<string, string> | undefined,
  site: string,
  address: string,
): Record<string, string> {
  const next = { ...(aliases ?? {}) };
  if (address === '') {
    delete next[site];
  } else {
    next[site] = address;
  }
  return next;
}
