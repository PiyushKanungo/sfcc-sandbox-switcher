/**
 * Collecting and managing the storefronts on a sandbox.
 *
 * Three things shape this flow, all learned from using it:
 *
 * **A site id belongs to the project; an alias belongs to one instance.** `RefArch` is
 * `RefArch` on dev, QA and staging, so a site id is saved once for the whole list. A domain
 * is not: `shop.example.com` is one box, and dev's alias is a different host. So the kind you
 * pick decides where it is stored, and the prompts say which is happening.
 *
 * **Sites belong to the project, not the instance.** `RefArch` is `RefArch` on dev, QA and
 * staging. Asking per sandbox meant answering the same question once per instance and getting
 * it wrong on the one you forgot, so an answer given here is stored once and inherited by
 * every sandbox in the list. That is also why the shared list is managed from the picker
 * rather than from a sandbox's row: putting a list-wide action on one row would misrepresent
 * what it does, the same reason the password key sits in the title bar. The exception — an
 * instance genuinely hosting something different — is reached deliberately through the
 * pencil, which edits that one entry.
 *
 * **Choosing to add one is already the decision to keep it.** There was a confirmation toast
 * afterwards, in the corner, easy to miss and pointless to answer: nobody enters a storefront
 * they do not want. It saves immediately now.
 *
 * **A site id is not a name.** `RefArchGlobal` tells you little and a URL tells you less, so a
 * storefront can carry a label and the pickers show it.
 *
 * The kind question — site id or full URL — stays. `abcd-001` and its full address are two
 * spellings of one idea, so inferring is helpful for hostnames; `RefArch` and
 * `https://shop.example.com` are a name inside Business Manager and a domain, and guessing
 * which you meant only hides the question. Asking also makes each prompt's validation
 * specific rather than one message covering both and therefore describing neither.
 */

import {
  type Sandbox,
  type Storefront,
  isStorefrontUrl,
  sandboxLabel,
  storefrontLabel,
  storefrontUrl,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';

/** What kind of storefront reference the user is entering. */
type StorefrontKind = 'id' | 'url';

interface KindItem extends vscode.QuickPickItem {
  /** Named `choice` because `kind` on a QuickPickItem means something else entirely. */
  choice: StorefrontKind;
}

/**
 * Ask for one storefront: which kind, the value, then an optional name.
 *
 * @param sandbox the instance this is being added from, when there is one. Its hostname
 *   validates the value, and its name explains where a URL will be saved.
 * @returns the storefront, or undefined if the user backed out of any step.
 */
export async function promptForStorefront(sandbox?: Sandbox): Promise<Storefront | undefined> {
  // The kind decides the scope, so the rows say so rather than leaving it to be discovered.
  const items: KindItem[] = [
    {
      label: '$(tag) Site id',
      description: 'RefArch',
      detail: 'Saved for every sandbox — a site id means the same thing on each',
      choice: 'id',
    },
    {
      label: '$(link) Full URL',
      description: 'https://shop.example.com',
      detail:
        sandbox === undefined
          ? 'Opened exactly as entered — saved for every sandbox'
          : `Saved for ${sandboxLabel(sandbox)} only — a domain points at one instance`,
      choice: 'url',
    },
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title: 'Add a storefront — which are you entering?',
  });
  if (picked === undefined) {
    return undefined;
  }

  const entered =
    picked.choice === 'id'
      ? await vscode.window.showInputBox({
          title: 'Add a storefront — site id',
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
          title: 'Add a storefront — URL',
          prompt:
            sandbox === undefined
              ? 'The full address, including https://.'
              : `The full address, including https://. Saved for ${sandboxLabel(sandbox)}, ` +
                'since an alias resolves to one instance.',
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

  // The builder is the final word; anything it rejects never reaches the list. Managing the
  // shared list is not done from any one instance, so there is not always a hostname to build
  // against — the field validation above has already had its say in that case.
  if (sandbox !== undefined) {
    try {
      storefrontUrl(sandbox.hostname, site);
    } catch (error) {
      void vscode.window.showErrorMessage((error as Error).message);
      return undefined;
    }
  }

  // Optional, and last, so leaving it blank costs one keystroke. A site id often needs no
  // name; a URL almost always does.
  const label = await vscode.window.showInputBox({
    title: 'Add a storefront — name it (optional)',
    prompt: 'What you call this storefront. Leave blank to show it as entered.',
    placeHolder: picked.choice === 'url' ? 'US storefront' : '',
  });
  if (label === undefined) {
    return undefined;
  }

  return label.trim() === '' ? { site } : { site, label: label.trim() };
}

/** Describe a stored storefront for a list row. */
export function describeStorefront(storefront: Storefront): {
  label: string;
  description: string;
} {
  const kind = isStorefrontUrl(storefront.site) ? 'URL' : 'site id';
  return {
    label: storefrontLabel(storefront),
    // When a label is shown, the row still has to say what it actually points at.
    description: storefront.label === undefined ? kind : `${storefront.site} · ${kind}`,
  };
}

interface ManageItem extends vscode.QuickPickItem {
  action: 'add' | 'remove' | 'inherit';
  storefront?: Storefront;
}

/** What a management screen is editing, which decides where a change is written. */
export interface StorefrontScope {
  /** The list being edited. */
  sites: Storefront[];
  /** The shared list, for explaining what a sandbox would otherwise inherit. */
  shared: Storefront[];
  /**
   * The sandbox whose own list is being edited, or undefined for the shared list.
   *
   * Its hostname also validates what is entered; the shared list has no single instance to
   * validate against, which is precisely why it is managed from the picker rather than a row.
   */
  sandbox?: Sandbox;
}

/**
 * Add or remove storefronts.
 *
 * @returns the new list, or undefined if nothing changed. An empty array means "clear it",
 *   which the caller turns into removing the field entirely. `null` means "stop overriding
 *   and inherit the shared list again".
 */
export async function manageStorefronts(
  scope: StorefrontScope,
): Promise<Storefront[] | null | undefined> {
  const { sites, shared, sandbox } = scope;

  const items: ManageItem[] = [
    {
      label: '$(add) Add a storefront…',
      detail:
        sandbox === undefined
          ? 'Available on every sandbox in your list'
          : `Adds to ${sandboxLabel(sandbox)} only`,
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

  // Only offered where it means something: this entry has storefronts of its own to drop.
  if (sandbox?.sites !== undefined && sandbox.sites.length > 0) {
    items.push({
      label: '$(discard) Remove all of this sandbox’s own storefronts',
      detail:
        shared.length === 0
          ? 'Leaves it with none'
          : `Leaves the shared ones: ${shared.map((s) => storefrontLabel(s)).join(' · ')}`,
      action: 'inherit',
    });
  }

  const picked = await vscode.window.showQuickPick(items, {
    title:
      sandbox === undefined
        ? 'Storefronts — shared by every sandbox'
        : `Storefronts for ${sandboxLabel(sandbox)}`,
    placeHolder: placeholderFor(scope),
  });
  if (picked === undefined) {
    return undefined;
  }

  if (picked.action === 'inherit') {
    return null;
  }

  if (picked.action === 'add') {
    const added = await promptForStorefront(sandbox);
    if (added === undefined) {
      return undefined;
    }
    if (sites.some((existing) => existing.site === added.site)) {
      void vscode.window.showInformationMessage('That storefront is already on this list.');
      return undefined;
    }
    return [...sites, added];
  }

  return sites.filter((storefront) => storefront.site !== picked.storefront?.site);
}

function placeholderFor({ sites, shared, sandbox }: StorefrontScope): string {
  if (sites.length > 0) {
    return `${sites.length} configured`;
  }
  return sandbox !== undefined && shared.length > 0
    ? `Nothing of its own — it also shows ${shared.length} shared`
    : 'None configured yet';
}
