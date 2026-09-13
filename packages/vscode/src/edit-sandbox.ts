/**
 * Editing an existing sandbox without opening the JSON (R5).
 *
 * A tool whose whole premise is "stop hand-editing config" should not require hand-editing
 * config to change a code version. One field at a time, because that is how the need actually
 * arises — you want to change one thing, not re-answer six prompts.
 */

import {
  type Sandbox,
  type SandboxChanges,
  normalizeHostname,
  sandboxLabel,
  storefrontLabel,
  updateSandbox,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { PROTECTED_DETAIL, offerToAdd } from './add-sandbox';
import { listFileFor } from './list-files';
import { manageStorefronts } from './storefronts';
import type { Session } from './session';

interface FieldItem extends vscode.QuickPickItem {
  field: keyof SandboxChanges;
  /** Optional fields can be cleared; hostname cannot. */
  clearable: boolean;
}

function fieldItems(sandbox: Sandbox): FieldItem[] {
  const shown = (value: string | undefined): string => value ?? '(not set)';

  return [
    {
      field: 'label',
      label: 'Label',
      description: shown(sandbox.label),
      detail: 'Name shown in the picker',
      clearable: true,
    },
    {
      field: 'hostname',
      label: 'Address',
      description: sandbox.hostname,
      detail: 'The instance this entry points at',
      clearable: false,
    },
    {
      field: 'codeVersion',
      label: 'Code version',
      description: shown(sandbox.codeVersion),
      detail: 'Written on switch. Clear it to leave dw.json’s code version alone',
      clearable: true,
    },
    {
      field: 'username',
      label: 'Username',
      description: shown(sandbox.username),
      detail: 'Business Manager username for this instance',
      clearable: true,
    },
    {
      field: 'sites',
      label: 'Storefronts',
      description:
        sandbox.sites === undefined ? 'shared only' : `${sandbox.sites.length} of its own`,
      detail:
        sandbox.sites === undefined
          ? 'Shows the shared list — add an alias here for this instance alone'
          : sandbox.sites.map((storefront) => storefrontLabel(storefront)).join(' · '),
      clearable: false,
    },
    {
      field: 'protected',
      label: 'Protected',
      description: sandbox.protected ? 'yes' : 'no',
      detail: 'Ask for confirmation before switching here',
      clearable: false,
    },
  ];
}

/** Ask for the new value of one field. Returns undefined when the user backs out. */
async function askForValue(
  sandbox: Sandbox,
  item: FieldItem,
  session: Session & { kind: 'ready' },
): Promise<SandboxChanges | undefined> {
  const name = sandboxLabel(sandbox);

  if (item.field === 'sites') {
    // Storefronts are a list, so they are managed rather than retyped: a text box holding
    // comma-separated values would make removing one an editing exercise.
    //
    // Editing *this entry* is the deliberate way to give one instance its own storefronts, so
    // everything done here is written to the entry — a site id included, which is how you say
    // "this site exists only on this box". The shared list is edited from the picker instead.
    const result = await manageStorefronts(
      { sites: sandbox.sites ?? [], shared: session.sites, sandbox },
      { screen: 'sandbox', sandbox, existing: sandbox.sites ?? [] },
    );
    if (result === undefined) {
      return undefined;
    }
    if (result.kind === 'clear') {
      return { sites: null };
    }
    const sites =
      result.kind === 'add'
        ? [...(sandbox.sites ?? []), result.added.storefront]
        : result.sites;

    // An empty list means this entry has nothing of its own, which is the same as not
    // declaring any — so the key goes rather than being left as `"sites": []`.
    return { sites: sites.length === 0 ? null : sites };
  }

  if (item.field === 'protected') {
    const picked = await vscode.window.showQuickPick(
      [
        { label: 'No', detail: 'Switch without confirmation', value: false },
        {
          label: 'Yes — protected',
          detail: PROTECTED_DETAIL,
          value: true,
        },
      ],
      { title: `${name} — is this shared with other people?` },
    );
    return picked === undefined ? undefined : { protected: picked.value };
  }

  if (item.field === 'hostname') {
    const entered = await vscode.window.showInputBox({
      title: `${name} — address`,
      prompt: 'The sandbox address, or an on-demand id like "abcd-001".',
      value: sandbox.hostname,
      validateInput: (value) => {
        if (value.trim() === '') {
          return 'Enter the sandbox address.';
        }
        try {
          normalizeHostname(value);
          return undefined;
        } catch (error) {
          // Safe to show: the message never quotes the value (R13).
          return (error as Error).message;
        }
      },
    });
    return entered === undefined ? undefined : { hostname: entered };
  }

  const current =
    item.field === 'label'
      ? sandbox.label
      : item.field === 'codeVersion'
        ? sandbox.codeVersion
        : sandbox.username;

  const entered = await vscode.window.showInputBox({
    title: `${name} — ${item.label.toLowerCase()}`,
    prompt: item.clearable ? 'Leave blank to clear this field.' : undefined,
    value: current ?? '',
  });
  if (entered === undefined) {
    return undefined;
  }

  // Blank clears rather than storing an empty string, which nothing would want.
  const value = entered.trim() === '' ? null : entered;
  return { [item.field]: value };
}

/**
 * Run the edit flow.
 *
 * @returns true when something was written, so the caller knows to refresh.
 */
export async function editSandbox(session: Session & { kind: 'ready' }): Promise<boolean> {
  if (session.sandboxes.length === 0) {
    await offerToAdd('There are no sandboxes to edit yet.', session);
    return false;
  }

  const pickedSandbox = await vscode.window.showQuickPick(
    session.sandboxes.map((sandbox) => ({
      label: sandboxLabel(sandbox),
      description: sandbox.hostname,
      detail: sandbox.source === 'user' ? 'Personal list' : 'Project list',
      sandbox,
    })),
    { title: 'Edit sandbox — which one?', matchOnDescription: true },
  );
  if (pickedSandbox === undefined) {
    return false;
  }

  return editSandboxEntry(pickedSandbox.sandbox, session);
}

/**
 * Edit one already-chosen sandbox.
 *
 * Split out so the pencil button on a picker row can go straight to the fields — having
 * clicked a specific entry, being asked which entry you meant would be daft.
 *
 * @returns true when something was written.
 */
export async function editSandboxEntry(
  sandbox: Sandbox,
  session: Session & { kind: 'ready' },
): Promise<boolean> {
  const pickedField = await vscode.window.showQuickPick(fieldItems(sandbox), {
    title: `Edit ${sandboxLabel(sandbox)} — which field?`,
  });
  if (pickedField === undefined) {
    return false;
  }

  const changes = await askForValue(sandbox, pickedField, session);
  if (changes === undefined) {
    return false;
  }

  const file = listFileFor(sandbox, session);
  try {
    const updated = updateSandbox(file, sandbox.id, changes);
    if (!updated) {
      void vscode.window.showWarningMessage(
        `"${sandbox.id}" could not be found in its list file. It may have been edited elsewhere.`,
      );
      return false;
    }
    vscode.window.setStatusBarMessage(`$(check) Updated ${sandboxLabel(sandbox)}`, 4000);
    return true;
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not update sandbox: ${(error as Error).message}`);
    return false;
  }
}
