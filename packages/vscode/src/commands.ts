/**
 * Command handlers.
 *
 * Every one starts by resolving the session, because a command can be invoked from the palette
 * at any moment — including with no folder open, a `dw.js` project, or a `dw.json` somebody
 * has just broken. Explaining the situation beats failing silently.
 */

import {
  businessManagerUrl,
  logsUrl,
  shortenHostname,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { chooseAiTools } from './ai/connect';
import { runAddSandbox, saveActiveSandbox } from './add-sandbox';
import { showDiagnostics } from './diagnostics';
import { editSandbox, editSandboxEntry } from './edit-sandbox';
import { importSandboxes } from './import-configs';
import type { ProphetUploads } from './prophet';
import { runRemoveSandbox } from './remove-sandbox';
import {
  manageSharedStorefronts,
  openStorefrontFor,
  showSandboxActions,
} from './sandbox-actions';
import {
  addKey,
  addSignIn,
  forgetPassword,
  forgetSignIn,
  removeKey,
  setKey,
  updatePassword,
} from './sign-in-actions';
import type { PageRequest, SignInPage } from './sign-in-page';
import { type Ready, type SignInTarget, signInTargets } from './sign-ins';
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
  uploads: ProphetUploads;
  /** The passwords and keys page. */
  page: SignInPage;
  /** The extension's own folder under the home directory. */
  home: string;
  /** Answers that hold for every project. */
  memory: vscode.Memento | undefined;
  diagnosticsChannel: vscode.OutputChannel;
  extensionVersion: string;
}

/** Surface list problems when the picker opens, rather than as startup noise. */
/**
 * Report sandbox list problems, at most once per distinct set per activation.
 *
 * A permanently slightly-wrong entry used to warn on every single picker open, which is the
 * pattern `git-warning.ts` calls out: a repeat popup teaches people to dismiss without
 * reading. Once is enough to be noticed and not enough to become furniture.
 */
function reportListProblems(
  session: Session & { kind: 'ready' },
  reported: Set<string>,
): void {
  if (session.problems.length === 0) {
    return;
  }

  const signature = session.problems.join('\u0000');
  if (reported.has(signature)) {
    return;
  }
  reported.add(signature);

  // The messages are not pasted in. Each leads with an absolute path, so joining three of
  // them produced an unreadable toast containing the developer's home directory and project
  // folder — in a product whose diagnostics report exists to strip exactly that. The report
  // is where the detail belongs, and it redacts.
  void vscode.window
    .showWarningMessage(
      session.problems.length === 1
        ? 'One sandbox entry was skipped because it could not be read.'
        : `${session.problems.length} sandbox entries were skipped because they could not be read.`,
      'Show diagnostics',
    )
    .then((choice) => {
      if (choice === 'Show diagnostics') {
        void vscode.commands.executeCommand('sfccSandboxSwitcher.showDiagnostics');
      }
    });
}

async function runSwitch(context: CommandContext, reported: Set<string>): Promise<void> {
  const ready = context.requireReady();
  if (ready === undefined) {
    return;
  }

  reportListProblems(ready, reported);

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
    await editSandboxEntry(choice.sandbox, ready, context);
    context.refresh();
    return;
  }

  if (choice.kind === 'actions') {
    const outcome = await showSandboxActions(
      choice.sandbox,
      ready,
      context.secrets,
    );
    if (outcome.changed) {
      context.refresh();
    }
    return;
  }

  if (choice.kind === 'save-active') {
    await saveActiveSandbox(ready);
    context.refresh();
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
    context.page.show();
    return;
  }

  try {
    const outcome = await switchTo(choice.target, ready, context.secrets, context.uploads);
    if (outcome !== undefined) {
      vscode.window.setStatusBarMessage(`$(check) Switched to ${outcome.description}`, 4000);

      // An address typed by hand is otherwise a one-way street: to keep the sandbox you are
      // now on you had to reopen the picker and retype what you had just typed. Offered,
      // never assumed — saving an entry and repointing the workspace stay separate decisions.
      if (choice.target.kind === 'ad-hoc') {
        context.refresh();
        const keep = await vscode.window.showInformationMessage(
          `Switched to ${outcome.description}. It is not saved to your list.`,
          'Save it',
        );
        if (keep === 'Save it') {
          const refreshed = context.requireReady();
          if (refreshed !== undefined) {
            await saveActiveSandbox(refreshed);
          }
        }
      }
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
  if (ready === undefined) {
    return;
  }
  if (ready.hostname === undefined) {
    // Used to return in silence: a palette command that does nothing and says nothing.
    void vscode.window.showInformationMessage('dw.json has no address, so nothing is stored.');
    return;
  }

  const target = activeTarget(ready);
  if (target === undefined) {
    void vscode.window.showInformationMessage('No username is configured for this sandbox.');
    return;
  }
  await forgetSignIn(target, ready, context);
}

/** The sign-in for the sandbox in use, when it has a username to be filed under. */
function activeTarget(ready: Ready): SignInTarget | undefined {
  return signInTargets(ready).find(
    (target) => target.sandbox.hostname === ready.hostname && target.username !== '',
  );
}

/** Do what a button on the passwords and keys page asked for. */
export async function runPageRequest(
  request: PageRequest,
  context: Pick<CommandContext, 'refresh' | 'requireReady' | 'secrets' | 'uploads'>,
): Promise<void> {
  // Read afresh: the page may have been open since before the list or the file changed.
  const ready = context.requireReady();
  if (ready === undefined) {
    return;
  }
  const target = signInTargets(ready).find((candidate) => candidate.account === request.account);

  switch (request.action) {
    case 'add-key':
      await addKey(ready, context);
      break;
    case 'update-password':
      await updatePassword(request.username ?? '', ready, context);
      break;
    case 'forget-password':
      await forgetPassword(request.username ?? '', ready, context);
      break;
    default:
      if (target === undefined) {
        break;
      }
      if (request.action === 'add-sign-in') {
        await addSignIn(target, ready, context);
      } else if (request.action === 'edit-sandbox') {
        await editSandboxEntry(target.sandbox, ready, context);
      } else if (request.action === 'set-key') {
        await setKey(target, ready, context);
      } else if (request.action === 'forget-key') {
        await removeKey(target, ready, context);
      }
  }
  context.refresh();
}

/** Open a target for the active sandbox, explaining when there is not one. */
async function runOpenForActive(
  context: CommandContext,
  what: 'storefront' | 'logs',
): Promise<void> {
  const ready = context.requireReady();
  if (ready === undefined) {
    return;
  }
  if (ready.hostname === undefined) {
    void vscode.window.showInformationMessage(`No active sandbox to open the ${what} for.`);
    return;
  }

  // The row menu acts on the row; this acts on the instance in use, which is what "active"
  // means everywhere else in the product. A saved entry brings its storefronts with it.
  const active = ready.active ?? {
    id: shortenHostname(ready.hostname),
    hostname: ready.hostname,
    protected: false,
    source: 'project' as const,
  };

  if (what === 'logs') {
    await vscode.env.openExternal(vscode.Uri.parse(logsUrl(active.hostname)));
    return;
  }
  if (await openStorefrontFor(active, ready)) {
    context.refresh();
  }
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
  // Per activation, so a reload starts the warnings over and a test window cannot inherit
  // another's.
  const reported = new Set<string>();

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
    command('sfccSandboxSwitcher.switch', () => runSwitch(context, reported)),

    command('sfccSandboxSwitcher.addSandbox', async () => {
      const ready = context.requireReady();
      if (ready !== undefined) {
        await runAddSandbox(ready);
        context.refresh();
      }
    }),

    command('sfccSandboxSwitcher.importSandboxes', async () => {
      const ready = context.requireReady();
      if (ready !== undefined && (await importSandboxes(ready, context.secrets))) {
        context.refresh();
      }
    }),

    command('sfccSandboxSwitcher.editSandbox', async () => {
      const ready = context.requireReady();
      if (ready !== undefined && (await editSandbox(ready, context))) {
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

    command('sfccSandboxSwitcher.updatePassword', () => {
      if (context.requireReady() !== undefined) {
        context.page.show();
      }
    }),

    command('sfccSandboxSwitcher.openStorefront', () =>
      runOpenForActive(context, 'storefront'),
    ),

    command('sfccSandboxSwitcher.openLogs', () => runOpenForActive(context, 'logs')),

    command('sfccSandboxSwitcher.clearCredential', () =>
      runClearCredential(context),
    ),

    command('sfccSandboxSwitcher.connectAiTools', async () => {
      await chooseAiTools(context.home, context.memory);
      context.refresh();
    }),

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
