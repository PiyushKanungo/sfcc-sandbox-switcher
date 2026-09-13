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

/** Where a new storefront will be written. Decided before asking, never inferred after. */
export type StorefrontTarget =
  | { kind: 'shared' }
  | { kind: 'sandbox'; sandbox: Sandbox };

/**
 * Which screen is adding, which decides how a target is chosen.
 *
 * - `row` — the ⋯ menu of one sandbox: a site id is shared, a URL is that instance's.
 * - `shared` — the picker's list-wide screen: a site id is shared, a URL has to be told
 *   which instance it belongs to, because a domain resolves to exactly one.
 * - `sandbox` — the pencil, editing one entry: everything goes to that entry.
 */
export type AddPolicy = { existing: Storefront[] } & (
  | { screen: 'row'; sandbox: Sandbox }
  | { screen: 'shared'; sandboxes: Sandbox[] }
  | { screen: 'sandbox'; sandbox: Sandbox }
);

/** A storefront together with where it is to be written. */
export interface AddedStorefront {
  storefront: Storefront;
  target: StorefrontTarget;
}

/**
 * Is this one already on the list being added to?
 *
 * Checked in `validateInput`, where the user can still change it, rather than after three
 * prompts have been answered and discarded. A site id is not a secret, so unlike the values
 * R13 protects it is safe to reflect the fact of a match.
 */
function alreadyListed(policy: AddPolicy, value: string): boolean {
  const site = value.trim();
  return policy.existing.some((storefront) => storefront.site === site);
}

/** Where a storefront of this kind goes under this policy. */
function targetFor(policy: AddPolicy, isUrl: boolean): StorefrontTarget | 'ask' {
  if (policy.screen === 'sandbox') {
    return { kind: 'sandbox', sandbox: policy.sandbox };
  }
  if (!isUrl) {
    return { kind: 'shared' };
  }
  return policy.screen === 'row' ? { kind: 'sandbox', sandbox: policy.sandbox } : 'ask';
}

/** What the kind row promises, derived from the same rule that will be applied. */
function describeTarget(policy: AddPolicy, isUrl: boolean): string {
  const target = targetFor(policy, isUrl);
  if (target === 'ask') {
    return 'A domain points at one instance — you will choose which';
  }
  return target.kind === 'shared'
    ? 'Saved for every sandbox — a site id means the same thing on each'
    : `Saved for ${sandboxLabel(target.sandbox)} only`;
}

/**
 * Ask for one storefront: which kind, the value, then an optional name.
 *
 * The destination is decided by `policy` and the kind chosen, and the rows say which is about
 * to happen. It is returned alongside the storefront rather than re-derived by the caller —
 * the three callers previously each inferred it differently, so two of them contradicted the
 * text the user had just read.
 *
 * @returns the storefront and its destination, or undefined if the user backed out.
 */
export async function promptForStorefront(
  policy: AddPolicy,
): Promise<AddedStorefront | undefined> {
  const items: KindItem[] = [
    {
      label: '$(tag) Site id',
      description: 'RefArch',
      detail: describeTarget(policy, false),
      choice: 'id',
    },
    {
      label: '$(link) Full URL',
      description: 'https://shop.example.com',
      detail: describeTarget(policy, true),
      choice: 'url',
    },
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title: 'Add a storefront — which kind are you entering?',
  });
  if (picked === undefined) {
    return undefined;
  }

  const isUrl = picked.choice === 'url';
  const entered = isUrl
    ? await vscode.window.showInputBox({
        title: 'Add a storefront — URL',
        prompt: 'The full address, including https://.',
        placeHolder: 'https://shop.example.com',
        validateInput: (value) => {
          if (value.trim() === '') {
            return 'Enter the storefront URL.';
          }
          if (!isStorefrontUrl(value)) {
            return 'A storefront URL must begin with https:// or http://.';
          }
          return alreadyListed(policy, value) ? 'That storefront is already listed.' : undefined;
        },
      })
    : await vscode.window.showInputBox({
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
          if (!/^[A-Za-z0-9_-]+$/.test(value.trim())) {
            // The message never quotes the value: this field takes free text (R13).
            return 'A site id may only contain letters, digits, dash and underscore.';
          }
          return alreadyListed(policy, value) ? 'That storefront is already listed.' : undefined;
        },
      });

  if (entered === undefined) {
    return undefined;
  }
  const site = entered.trim();

  let target = targetFor(policy, isUrl);
  if (target === 'ask') {
    const chosen = await chooseSandboxFor(policy.screen === 'shared' ? policy.sandboxes : []);
    if (chosen === undefined) {
      return undefined;
    }
    target = { kind: 'sandbox', sandbox: chosen };
  }

  // The builder is the final word; anything it rejects never reaches the list. Only a
  // sandbox-bound storefront has a host to build against.
  if (target.kind === 'sandbox') {
    try {
      storefrontUrl(target.sandbox.hostname, site);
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
    placeHolder: isUrl ? 'US storefront' : '',
  });
  if (label === undefined) {
    return undefined;
  }

  return {
    storefront: label.trim() === '' ? { site } : { site, label: label.trim() },
    target,
  };
}

/** Ask which instance a domain belongs to. */
async function chooseSandboxFor(sandboxes: Sandbox[]): Promise<Sandbox | undefined> {
  const picked = await vscode.window.showQuickPick(
    sandboxes.map((sandbox) => ({
      label: sandboxLabel(sandbox),
      description: sandbox.hostname,
      sandbox,
    })),
    {
      title: 'Add a storefront — which sandbox is this address for?',
      placeHolder: 'An alias resolves to one instance, so it is saved on that entry',
    },
  );
  return picked?.sandbox;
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
 * What one turn of the management screen decided.
 *
 * An addition carries its own destination, because on the shared screen a URL belongs to one
 * instance rather than to the list being edited. Returning it rather than an array is what
 * stops the caller re-deciding and contradicting what the user was told.
 */
export type ManageResult =
  | { kind: 'add'; added: AddedStorefront }
  | { kind: 'set'; sites: Storefront[] }
  | { kind: 'clear' };

/**
 * Add or remove storefronts.
 *
 * @returns what to do, or undefined if the user backed out.
 */
export async function manageStorefronts(
  scope: StorefrontScope,
  policy: AddPolicy,
): Promise<ManageResult | undefined> {
  const { sites, shared, sandbox } = scope;

  const items: ManageItem[] = [
    {
      label: '$(add) Add a storefront…',
      detail:
        sandbox === undefined
          ? 'A site id is shared; an address belongs to one sandbox'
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
      label: '$(discard) Go back to only the shared storefronts',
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
    return { kind: 'clear' };
  }

  if (picked.action === 'add') {
    const added = await promptForStorefront({ ...policy, existing: sites });
    if (added === undefined) {
      return undefined;
    }
    if (sites.some((existing) => existing.site === added.storefront.site)) {
      void vscode.window.showInformationMessage('That storefront is already on this list.');
      return undefined;
    }
    return { kind: 'add', added };
  }

  return {
    kind: 'set',
    sites: sites.filter((storefront) => storefront.site !== picked.storefront?.site),
  };
}

function placeholderFor({ sites, shared, sandbox }: StorefrontScope): string {
  if (sites.length > 0) {
    return `${sites.length} configured`;
  }
  return sandbox !== undefined && shared.length > 0
    ? `Nothing of its own — it also shows ${shared.length} shared`
    : 'None configured yet';
}
