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
  normalizeStorefrontAlias,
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
    title: 'Add a site — site id',
    prompt: 'The site id as it appears in Business Manager. It applies to every sandbox.',
    placeHolder: 'RefArch',
    validateInput: (value) => {
      const trimmed = value.trim();
      if (trimmed === '') {
        return 'Enter a site id.';
      }
      if (isStorefrontUrl(trimmed)) {
        return 'Enter the site id, not a URL. A sandbox reached through its own domain gets an alias instead.';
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
    title: 'Add a site — name it (optional)',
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
  | { kind: 'set'; sites: Storefront[]; removed: Storefront };

/**
 * Add or remove the project's sites.
 *
 * @returns what to do, or undefined if the user backed out.
 */
export async function manageStorefronts(
  sites: readonly Storefront[],
  /** Sandbox names holding an alias for a site, so removing one can say what it strands. */
  aliasedBy: (site: string) => readonly string[] = () => [],
): Promise<ManageResult | undefined> {
  const items: ManageItem[] = [
    {
      label: '$(add) Add a site…',
      detail: 'A site id from Business Manager — the same on every sandbox',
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
    title: 'Sites — what every sandbox can open',
    placeHolder: sites.length === 0 ? 'None configured yet' : `${sites.length} configured`,
  });
  if (picked === undefined) {
    return undefined;
  }

  if (picked.action === 'add') {
    const storefront = await promptForStorefront(sites);
    return storefront === undefined ? undefined : { kind: 'add', storefront };
  }

  const removed = picked.storefront;
  if (removed === undefined) {
    return undefined;
  }

  const confirmed = await vscode.window.showWarningMessage(
    `Remove "${storefrontLabel(removed)}" from every sandbox?`,
    {
      modal: true,
      detail: aliasWarning(removed.site, aliasedBy(removed.site)),
    },
    'Remove',
  );
  if (confirmed !== 'Remove') {
    return undefined;
  }

  return {
    kind: 'set',
    sites: sites.filter((storefront) => storefront.site !== removed.site),
    removed,
  };
}

/** Say what removing a site costs, naming the sandboxes whose alias it strands. */
function aliasWarning(site: string, aliasedBy: readonly string[]): string {
  const base = 'This removes the site from your list. Business Manager is untouched.';
  return aliasedBy.length === 0
    ? base
    : `${base}

Aliases for it on ${aliasedBy.join(', ')} stop being used. Clear them ` +
      'from "Storefront alias…" on each of those sandboxes.';
}

interface AliasItem extends vscode.QuickPickItem {
  /** Absent on the row that declines an alias. */
  site: string | undefined;
}

/**
 * Set this sandbox's aliases, one site at a time, until the user is done.
 *
 * A list rather than a single question. A project with five sites and a sandbox reached
 * through its own domain needs an address against several of them, and a picker that shows
 * all five and then acts on one is a list pretending to be a question — you would have to
 * walk back in four more times.
 *
 * So every site is a row carrying its current address, choosing one edits it, and the screen
 * comes back with that row updated. **Done** ends it. Escape is deliberately not the way to
 * finish: in the add-sandbox chain it abandons every answer already given.
 *
 * @returns the complete map to store, or undefined if the user backed out. `needs-site` asks
 *   the caller to go and add a site first.
 */
export async function promptForAliases(
  sandbox: Sandbox,
  sites: readonly Storefront[],
  /** Prefixes the title, so the add-sandbox chain can number this step like its siblings. */
  stepPrefix?: string,
): Promise<Record<string, string> | 'needs-site' | undefined> {
  const aliases: Record<string, string> = { ...(sandbox.aliases ?? {}) };

  // An alias whose site has since been removed from the project is still in the file, and
  // this is the only screen that can reach it. Leaving it out made it unreachable except by
  // hand-editing `sandboxes.json` — the exact act this extension exists to remove.
  const orphaned = Object.keys(aliases).filter(
    (site) => !sites.some((storefront) => storefront.site === site),
  );

  if (sites.length === 0 && orphaned.length === 0) {
    const choice = await vscode.window.showInformationMessage(
      'An alias is the URL one sandbox answers on for a site, so there has to be a site first.',
      'Add a site…',
    );
    return choice === 'Add a site…' ? 'needs-site' : undefined;
  }

  for (;;) {
    const set = Object.keys(aliases).length;
    const items: AliasItem[] = [
      {
        label: '$(check) Done',
        detail:
          set === 0
            ? `${sandboxLabel(sandbox)} answers on the standard address for every site`
            : `${set === 1 ? '1 alias' : `${set} aliases`} on ${sandboxLabel(sandbox)}`,
        site: undefined,
      },
      ...sites.map((storefront) => ({
        label: storefrontLabel(storefront),
        description: aliases[storefront.site],
        detail:
          aliases[storefront.site] === undefined
            ? `Standard address on ${sandbox.hostname}`
            : 'Answers here instead',
        site: storefront.site,
      })),
      ...orphaned.map((site) => ({
        label: site,
        description: aliases[site],
        detail: 'No longer a site in this project — clear it to remove the alias',
        site,
      })),
    ];

    const picked = await vscode.window.showQuickPick(items, {
      title: stepPrefix ?? `Storefront aliases for ${sandboxLabel(sandbox)}`,
      placeHolder: 'Choose a site to set where this sandbox answers for it',
      matchOnDescription: true,
    });
    if (picked === undefined) {
      return undefined;
    }
    if (picked.site === undefined) {
      return aliases;
    }

    const address = await askForAddress(sandbox, picked.site, aliases[picked.site]);
    if (address === undefined) {
      // Backing out of one address returns to the list rather than abandoning the screen:
      // the question was "which site", and that is still answerable.
      continue;
    }
    if (address === '') {
      delete aliases[picked.site];
    } else {
      aliases[picked.site] = address;
    }
  }
}

/**
 * Ask where this sandbox answers for one site.
 *
 * @returns the address, `''` to use the standard one, or undefined if the user backed out.
 */
async function askForAddress(
  sandbox: Sandbox,
  site: string,
  existing: string | undefined,
): Promise<string | undefined> {
  const address = await vscode.window.showInputBox({
    title: `${sandboxLabel(sandbox)} — ${site}`,
    prompt:
      `The address this sandbox answers on for ${site} — the alias as Business Manager ` +
      'shows it, under SEO → Aliases. Leave blank to use the standard address.',
    placeHolder: 'dev-shop.example.com',
    value: existing ?? '',
    // Liberal about the form, explicit about the result. Business Manager lists aliases as
    // bare hosts, so demanding a scheme meant being refused every time you pasted one — but
    // quietly rewriting what somebody typed is its own surprise. This takes either form and
    // shows, as you type, exactly what will be stored.
    validateInput: (value) => {
      if (value.trim() === '') {
        return undefined;
      }
      let normalized: string;
      try {
        normalized = normalizeStorefrontAlias(value);
      } catch (error) {
        // Safe to surface: the message never quotes the value (R13).
        return (error as Error).message;
      }
      // Info rather than Error, so it explains without blocking Enter.
      return normalized === value.trim()
        ? undefined
        : {
            message: `Saved as ${normalized}`,
            severity: vscode.InputBoxValidationSeverity.Info,
          };
    },
  });

  if (address === undefined) {
    return undefined;
  }
  return address.trim() === '' ? '' : normalizeStorefrontAlias(address);
}
