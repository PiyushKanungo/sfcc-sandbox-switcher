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
  updateSandbox,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { PROTECTED_DETAIL, offerToAdd } from './add-sandbox';
import { isShared, listFileFor } from './list-files';
import { promptForAliases } from './storefronts';
import type { ProphetUploads } from './prophet';
import type { SecretStorageCredentialStore } from './secret-storage';
import type { Session } from './session';
import { applyEdit } from './switch';
import { forgetUsername, rememberUsername, rememberedUsername } from './usernames';

/** What is needed to carry an edit through to `dw.json`. */
export interface EditContext {
  secrets: SecretStorageCredentialStore;
  uploads: ProphetUploads;
}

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
      detail: 'Written to dw.json when this sandbox is in use. Clear it to be asked again on the next switch',
      clearable: true,
    },
    {
      field: 'username',
      label: 'Username',
      description: shown(sandbox.username ?? rememberedUsername(sandbox.hostname)),
      detail: 'Business Manager username for this instance',
      clearable: true,
    },
    {
      field: 'webdavHostname',
      label: 'Upload address',
      description: shown(sandbox.webdavHostname),
      detail: 'Only for an instance whose files live at a separate address',
      clearable: true,
    },
    {
      field: 'aliases',
      label: 'Storefront aliases',
      description:
        sandbox.aliases === undefined ? '(none)' : `${Object.keys(sandbox.aliases).length} set`,
      detail:
        sandbox.aliases === undefined
          ? 'This sandbox answers on the standard address for every site'
          : Object.keys(sandbox.aliases).join(' · '),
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

  if (item.field === 'aliases') {
    // Entered against a site the project already has, so this is "where does this box answer
    // for RefArch?" rather than the vaguer "what is this sandbox's URL?". Blank removes one.
    const aliases = await promptForAliases(sandbox, session.sites);
    if (aliases === undefined || aliases === 'needs-site') {
      return undefined;
    }
    return { aliases: Object.keys(aliases).length === 0 ? null : aliases };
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
    item.field === 'webdavHostname'
      ? sandbox.webdavHostname
      : item.field === 'label'
      ? sandbox.label
      : item.field === 'codeVersion'
        ? sandbox.codeVersion
        : (sandbox.username ?? rememberedUsername(sandbox.hostname));

  const entered = await vscode.window.showInputBox({
    title: `${name} — ${item.label.toLowerCase()}`,
    prompt: item.clearable ? 'Leave blank to clear this field.' : undefined,
    value: current ?? '',
    validateInput: (value) => {
      if (item.field !== 'webdavHostname' || value.trim() === '') {
        return undefined;
      }
      try {
        normalizeHostname(value);
        return undefined;
      } catch (error) {
        return (error as Error).message;
      }
    },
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
export async function editSandbox(
  session: Session & { kind: 'ready' },
  context: EditContext,
): Promise<boolean> {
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

  return editSandboxEntry(pickedSandbox.sandbox, session, context);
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
  context: EditContext,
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
  // The team's list is not the place for one person's username.
  const username =
    typeof changes.username === 'string' &&
    sandbox.username === undefined &&
    isShared(file, session)
      ? changes.username.trim()
      : undefined;
  try {
    if (username !== undefined) {
      rememberUsername(sandbox.hostname, username);
    } else if (!updateSandbox(file, sandbox.id, changes)) {
      void vscode.window.showWarningMessage(
        `"${sandbox.id}" could not be found in its list file. It may have been edited elsewhere.`,
      );
      return false;
    }
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not update sandbox: ${(error as Error).message}`);
    return false;
  }

  // Cleared means "ask me again", which a remembered one would prevent.
  if (changes.username === null) {
    forgetUsername(sandbox.hostname);
  }

  const name = sandboxLabel(sandbox);
  try {
    const result = await applyEdit(sandbox, changes, session, context.secrets, context.uploads);
    if (result === 'declined') {
      void vscode.window.showWarningMessage(
        `"${name}" is updated in your list, but dw.json still has the old details. Choose it in ` +
          'the status bar to use the new ones.',
      );
    } else {
      vscode.window.setStatusBarMessage(
        `$(check) Updated ${name}${result === 'applied' ? ' and dw.json' : ''}`,
        4000,
      );
    }
  } catch (error) {
    void vscode.window.showErrorMessage(
      `"${name}" is updated in your list, but dw.json could not be: ${(error as Error).message}`,
    );
  }
  return true;
}
