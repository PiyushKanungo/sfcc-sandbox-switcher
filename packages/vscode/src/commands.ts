/**
 * Command handlers.
 *
 * Every one starts by resolving the session, because a command can be invoked from the palette
 * at any moment — including with no folder open, a `dw.js` project, or a `dw.json` somebody
 * has just broken. Explaining the situation beats failing silently.
 */

import { businessManagerUrl, credentialAccount } from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { runAddSandbox } from './add-sandbox';
import { showDiagnostics } from './diagnostics';
import { editSandbox, editSandboxEntry } from './edit-sandbox';
import { runRemoveSandbox } from './remove-sandbox';
import { manageSharedStorefronts, showSandboxActions } from './sandbox-actions';
import { handlePasswordChange, offerToReplaceActivePassword } from './update-password';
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
    // Adding never switches. Saving an entry and repointing the workspace are separate
    // decisions, and doing the second because the user asked for the first would move their
    // uploads without being asked.
    await runAddSandbox(ready);
    context.refresh();
    return;
  }

  if (choice.kind === 'edit') {
    // Straight to the fields — they clicked the pencil on a specific row.
    await editSandboxEntry(choice.sandbox, ready);
    context.refresh();
    return;
  }

  if (choice.kind === 'actions') {
    const outcome = await showSandboxActions(choice.sandbox, ready, context.secrets);
    if (outcome.changed) {
      context.refresh();
    }
    return;
  }

  if (choice.kind === 'storefronts') {
    // List-wide, so there is no sandbox to write against: the change goes to whichever list
    // file the entries themselves came from.
    if (await manageSharedStorefronts(ready)) {
      context.refresh();
    }
    return;
  }

  if (choice.kind === 'passwords') {
    if (await handlePasswordChange(ready, context.secrets)) {
      context.refresh();
    }
    return;
  }

  try {
    const outcome = await switchTo(choice.target, ready, context.secrets);
    if (outcome !== undefined) {
      vscode.window.setStatusBarMessage(`$(check) Switched to ${outcome.description}`, 4000);
    }
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not switch sandbox: ${(error as Error).message}`);
  }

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

  // Clearing the active sandbox's password is the purest form of the problem: the prompt that
  // would collect a new one happens on a switch, and there is nowhere to switch to.
  await offerToReplaceActivePassword(
    ready,
    context.secrets,
    `Removed the stored password for ${username}.`,
    [ready.hostname],
  );
}

/**
 * Register every command declared in package.json.
 *
 * The ids are matched against the manifest by a test, so a command declared but never
 * registered — which appears in the palette and does nothing — cannot ship.
 */
export function registerCommands(context: CommandContext): vscode.Disposable[] {
  /**
   * Register one command with an error boundary.
   *
   * Without this, anything that throws inside a handler surfaces as VS Code's own "Running
   * the contributed command … failed", which names no cause and offers no remedy. That
   * matters most in the worst case rather than the common one: on a machine where `dw.json`
   * is read-only — a locked checkout, or a DLP agent holding the file — a password update
   * writes the new secret to the keychain and *then* patches `dw.json`. The patch throws, the
   * summary never runs, and the developer is left with a keychain and a file that disagree,
   * behind a message that explains none of it. Saying what failed is the difference between a
   * puzzling extension and a diagnosable one.
   */
  const command = (id: string, run: () => Promise<void> | void): vscode.Disposable =>
    vscode.commands.registerCommand(id, async () => {
      try {
        await run();
      } catch (error) {
        // Safe to show: these messages describe the operation, never the values it handled.
        void vscode.window.showErrorMessage(
          `SFCC Sandbox Switcher: ${(error as Error).message || 'something went wrong.'}`,
        );
      }
    });

  return [
    command('sfccSandboxSwitcher.switch', () => runSwitch(context)),

    command('sfccSandboxSwitcher.addSandbox', async () => {
      const ready = context.requireReady();
      if (ready !== undefined) {
        await runAddSandbox(ready);
        context.refresh();
      }
    }),

    command('sfccSandboxSwitcher.editSandbox', async () => {
      const ready = context.requireReady();
      if (ready !== undefined && (await editSandbox(ready))) {
        context.refresh();
      }
    }),

    command('sfccSandboxSwitcher.removeSandbox', async () => {
      const ready = context.requireReady();
      if (ready !== undefined && (await runRemoveSandbox(ready, context.secrets))) {
        context.refresh();
      }
    }),

    command('sfccSandboxSwitcher.openBusinessManager', () =>
      runOpenBusinessManager(context),
    ),

    command('sfccSandboxSwitcher.updatePassword', async () => {
      const ready = context.requireReady();
      if (ready !== undefined && (await handlePasswordChange(ready, context.secrets))) {
        context.refresh();
      }
    }),

    command('sfccSandboxSwitcher.clearCredential', () =>
      runClearCredential(context),
    ),

    command('sfccSandboxSwitcher.showDiagnostics', async () => {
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
