/**
 * Command handlers.
 *
 * Every one starts by resolving the session, because a command can be invoked from the palette
 * at any moment — including with no folder open, a `dw.js` project, or a `dw.json` somebody
 * has just broken. Explaining the situation beats failing silently.
 */

import { businessManagerUrl, credentialAccount, shortenHostname } from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { runAddSandbox } from './add-sandbox';
import { showDiagnostics } from './diagnostics';
import { editSandbox, editSandboxEntry } from './edit-sandbox';
import { runRemoveSandbox } from './remove-sandbox';
import { updatePassword } from './update-password';
import type { SecretStorageCredentialStore } from './secret-storage';
import type { Session } from './session';
import { pickTarget, switchTo } from './switch';

/** What the command handlers need from the extension host. */
export interface CommandContext {
  /** Re-read the workspace and repaint. Called after anything that writes. */
  refresh: () => void;
  /** The session as of the last refresh. */
  current: () => Session;
  /** Resolve a usable session, or explain why there is not one. */
  requireReady: () => (Session & { kind: 'ready' }) | undefined;
  secrets: SecretStorageCredentialStore;
  diagnosticsChannel: vscode.OutputChannel;
  extensionVersion: string;
}

/** Surface list problems when the picker opens, rather than as startup noise. */
function reportListProblems(session: Session & { kind: 'ready' }): void {
  if (session.problems.length === 0) {
    return;
  }
  void vscode.window.showWarningMessage(
    `Some sandbox entries were skipped: ${session.problems.join(' ')}`,
  );
}

async function runSwitch(context: CommandContext): Promise<void> {
  const ready = context.requireReady();
  if (ready === undefined) {
    return;
  }

  reportListProblems(ready);

  const choice = await pickTarget(ready);
  if (choice === undefined) {
    return;
  }

  if (choice.kind === 'add') {
    // Seeded when the user typed an address and chose to keep it, so they are not asked to
    // retype what they just typed.
    await runAddSandbox(ready, choice.hostname === undefined ? {} : { hostname: choice.hostname });
    context.refresh();

    // Adding it was in service of using it, so go straight there rather than making them
    // reopen the picker and find the entry they just created.
    if (choice.hostname !== undefined) {
      await switchToNewlyAdded(choice.hostname, context);
    }
    return;
  }

  if (choice.kind === 'edit') {
    // Straight to the fields — they clicked the pencil on a specific row.
    await editSandboxEntry(choice.sandbox, ready);
    context.refresh();
    return;
  }

  try {
    const outcome = await switchTo(choice.target, ready, context.secrets);
    if (outcome !== undefined) {
      vscode.window.setStatusBarMessage(`$(check) Switched to ${outcome.description}`, 4000);
      context.refresh();

      if (outcome.unsaved !== undefined) {
        await offerToSave(outcome.unsaved, context);
      }
    }
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not switch sandbox: ${(error as Error).message}`);
  }

  context.refresh();
}

/**
 * Switch to a sandbox that was just added from the picker.
 *
 * Someone who typed an address and chose "add it to your list" wanted to work on that
 * instance; leaving them pointed somewhere else and expecting a second trip through the
 * picker would make saving feel like a detour rather than the direct route.
 */
async function switchToNewlyAdded(hostname: string, context: CommandContext): Promise<void> {
  const ready = context.requireReady();
  if (ready === undefined) {
    return;
  }

  const added = ready.sandboxes.find((sandbox) => sandbox.hostname === hostname);
  if (added === undefined) {
    // The add was abandoned, so there is nothing to switch to.
    return;
  }

  try {
    const outcome = await switchTo({ kind: 'sandbox', sandbox: added }, ready, context.secrets);
    if (outcome !== undefined) {
      vscode.window.setStatusBarMessage(`$(check) Switched to ${outcome.description}`, 4000);
    }
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not switch sandbox: ${(error as Error).message}`);
  }

  context.refresh();
}

/**
 * Offer to keep a hostname the user typed rather than picked.
 *
 * Switching by typing an address is a supported way to work (R4), but until now it was a dead
 * end: the sandbox you just proved you use was still absent from your list, and you had to
 * retype the whole thing through Add Sandbox to keep it. Offered rather than done
 * automatically, since a one-off switch to somebody else's instance should not silently
 * accumulate in your list.
 */
async function offerToSave(
  unsaved: { hostname: string; username: string },
  context: CommandContext,
): Promise<void> {
  const choice = await vscode.window.showInformationMessage(
    `${shortenHostname(unsaved.hostname)} is not in your sandbox list.`,
    'Save it',
    'Not now',
  );
  if (choice !== 'Save it') {
    return;
  }

  const ready = context.requireReady();
  if (ready === undefined) {
    return;
  }

  await runAddSandbox(ready, {
    hostname: unsaved.hostname,
    username: unsaved.username,
  });
  context.refresh();
}

async function runOpenBusinessManager(context: CommandContext): Promise<void> {
  const ready = context.requireReady();
  if (ready?.hostname === undefined) {
    void vscode.window.showInformationMessage('No active sandbox to open.');
    return;
  }
  await vscode.env.openExternal(vscode.Uri.parse(businessManagerUrl(ready.hostname)));
}

async function runClearCredential(context: CommandContext): Promise<void> {
  const ready = context.requireReady();
  if (ready?.hostname === undefined) {
    return;
  }

  const username = ready.active?.username ?? ready.dwJson.username;
  if (typeof username !== 'string' || username === '') {
    void vscode.window.showInformationMessage('No username is configured for this instance.');
    return;
  }

  await context.secrets.delete(credentialAccount(username, ready.hostname));
  void vscode.window.showInformationMessage(
    `Removed the stored password for ${username} on ${ready.hostname}.`,
  );
}

/**
 * Register every command declared in package.json.
 *
 * The ids are matched against the manifest by a test, so a command declared but never
 * registered — which appears in the palette and does nothing — cannot ship.
 */
export function registerCommands(context: CommandContext): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand('sfccSandboxSwitcher.switch', () => runSwitch(context)),

    vscode.commands.registerCommand('sfccSandboxSwitcher.addSandbox', async () => {
      const ready = context.requireReady();
      if (ready !== undefined) {
        await runAddSandbox(ready);
        context.refresh();
      }
    }),

    vscode.commands.registerCommand('sfccSandboxSwitcher.editSandbox', async () => {
      const ready = context.requireReady();
      if (ready !== undefined && (await editSandbox(ready))) {
        context.refresh();
      }
    }),

    vscode.commands.registerCommand('sfccSandboxSwitcher.removeSandbox', async () => {
      const ready = context.requireReady();
      if (ready !== undefined && (await runRemoveSandbox(ready, context.secrets))) {
        context.refresh();
      }
    }),

    vscode.commands.registerCommand('sfccSandboxSwitcher.openBusinessManager', () =>
      runOpenBusinessManager(context),
    ),

    vscode.commands.registerCommand('sfccSandboxSwitcher.updatePassword', async () => {
      const ready = context.requireReady();
      if (ready !== undefined && (await updatePassword(ready, context.secrets))) {
        context.refresh();
      }
    }),

    vscode.commands.registerCommand('sfccSandboxSwitcher.clearCredential', () =>
      runClearCredential(context),
    ),

    vscode.commands.registerCommand('sfccSandboxSwitcher.showDiagnostics', async () => {
      context.refresh();
      await showDiagnostics(
        context.diagnosticsChannel,
        context.current(),
        context.secrets,
        context.extensionVersion,
      );
    }),
  ];
}
