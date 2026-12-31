/**
 * SFCC Sandbox Switcher — extension entry point.
 *
 * This file is deliberately only wiring: what exists, what listens to what, and what gets
 * disposed. The behaviour lives in the modules it composes.
 *
 * The extension takes no privileged action of any kind: no child process, no native module,
 * no elevation, no network call. That is what lets it work on a managed corporate laptop
 * where EDR, AppLocker or PowerShell Constrained Language Mode would block a tool that shells
 * out (PRD §7.1).
 */

import * as vscode from 'vscode';
import { registerCommands, runPageRequest } from './commands';
import { warnAboutExpiry } from './expiry-warning';
import { warnAboutExposure } from './git-warning';
import { offerImport } from './import-configs';
import { warnAboutMismatch } from './mismatch-warning';
import { ProphetUploads } from './prophet';
import { SecretStorageCredentialStore } from './secret-storage';
import { type Session, readSession } from './session';
import { SignInPage } from './sign-in-page';
import { StatusBar } from './status-bar';

/** Debounce for filesystem events, which arrive in bursts when a tool rewrites a file. */
const REFRESH_DEBOUNCE_MS = 150;

export function activate(context: vscode.ExtensionContext): void {
  const secrets = new SecretStorageCredentialStore(context.secrets);
  const statusBar = new StatusBar();
  const diagnosticsChannel = vscode.window.createOutputChannel('SFCC Sandbox Switcher');
  context.subscriptions.push(statusBar, diagnosticsChannel);

  const uploads = new ProphetUploads();

  let session: Session = { kind: 'none' };
  let refreshTimer: NodeJS.Timeout | undefined;
  /** Say each thing once, not on every refresh. */
  const warnedAbout = new Set<string>();

  const refresh = (): void => {
    session = readSession();
    statusBar.render(session);
    warnAboutExposure(session, warnedAbout);
    warnAboutMismatch(session, warnedAbout);
    offerImport(session, context.workspaceState);
    void uploads.notice(session);
    void page.update();
    checkExpiry();
  };

  /** Once a day, since a window can stay open for weeks. */
  let expiryCheckedOn = '';
  const checkExpiry = (): void => {
    const today = new Date().toDateString();
    if (session.kind === 'ready' && today !== expiryCheckedOn) {
      expiryCheckedOn = today;
      void warnAboutExpiry(session, secrets, context.globalState);
    }
  };

  const scheduleRefresh = (): void => {
    if (refreshTimer !== undefined) {
      clearTimeout(refreshTimer);
    }
    refreshTimer = setTimeout(refresh, REFRESH_DEBOUNCE_MS);
  };

  // A pending timer would otherwise fire against a disposed status bar on teardown.
  context.subscriptions.push({
    dispose: () => {
      if (refreshTimer !== undefined) {
        clearTimeout(refreshTimer);
        refreshTimer = undefined;
      }
    },
  });

  // External edits must be reflected without a reload (A8): a hand edit, a git checkout, or
  // another tool rewriting the file all change where saves are going.
  const watcher = vscode.workspace.createFileSystemWatcher('**/{dw.json,dw.js,sandboxes.json}');
  watcher.onDidChange(scheduleRefresh);
  watcher.onDidCreate(scheduleRefresh);
  watcher.onDidDelete(scheduleRefresh);
  context.subscriptions.push(watcher);

  context.subscriptions.push(
    // The indicator follows the active editor in a multi-root workspace (see session.ts).
    vscode.window.onDidChangeActiveTextEditor(scheduleRefresh),
    vscode.workspace.onDidChangeWorkspaceFolders(scheduleRefresh),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('sfccSandboxSwitcher')) {
        // Placement changes need the item rebuilt, not just re-rendered.
        statusBar.applyConfiguration();
        refresh();
      }
    }),
  );

  /** Require a usable session, explaining the situation rather than failing silently. */
  const requireReady = (): (Session & { kind: 'ready' }) | undefined => {
    refresh();

    switch (session.kind) {
      case 'ready':
        return session;
      case 'unwritable':
        void vscode.window.showWarningMessage(
          'This project uses a dw.js module, which this extension will not rewrite. ' +
            'Convert it to dw.json to switch sandboxes.',
        );
        return undefined;
      case 'unreadable': {
        const file = session.file;
        void vscode.window.showErrorMessage(session.message, 'Open dw.json').then((choice) => {
          if (choice === 'Open dw.json') {
            void vscode.window.showTextDocument(vscode.Uri.file(file));
          }
        });
        return undefined;
      }
      case 'none':
        void vscode.window.showInformationMessage(
          'No dw.json found in this workspace. Create one to use the sandbox switcher.',
        );
        return undefined;
    }
  };

  const page = new SignInPage(
    secrets,
    () => (session.kind === 'ready' ? session : undefined),
    async (request) => {
      try {
        await runPageRequest(request, { refresh, requireReady, secrets, uploads });
      } catch (error) {
        // Describes the operation, never the value it handled.
        void vscode.window.showErrorMessage(
          `SFCC Sandbox Switcher: ${(error as Error).message || 'something went wrong.'}`,
        );
      }
    },
  );
  context.subscriptions.push(
    page,
    // Another window saving a key is a change to this page too.
    context.secrets.onDidChange(() => void page.update()),
  );

  context.subscriptions.push(
    ...registerCommands({
      refresh,
      current: () => session,
      requireReady,
      secrets,
      uploads,
      page,
      diagnosticsChannel,
      // Read from the host rather than hardcoded, so a rename or a fork reports itself
      // honestly in diagnostics.
      extensionVersion:
        (context.extension?.packageJSON as { version?: string } | undefined)?.version ?? 'unknown',
    }),
  );

  refresh();
}

export function deactivate(): void {
  // Nothing to tear down: every disposable is registered on the extension context.
}
