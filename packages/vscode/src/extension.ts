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

import { projectSandboxListPath, userConfigDir } from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { offerAiTools, refreshConnection } from './ai/connect';
import { AiRequests } from './ai/requests';
import { registerCommands, runPageRequest } from './commands';
import { warnAboutExpiry } from './expiry-warning';
import { FileChanges } from './file-changes';
import { warnAboutExposure } from './git-warning';
import { HandEdits } from './hand-edits';
import { offerImport } from './import-configs';
import { personalListPath } from './list-files';
import { warnAboutMismatch } from './mismatch-warning';
import { ProphetUploads } from './prophet';
import { SecretStorageCredentialStore } from './secret-storage';
import { type Session, readSession } from './session';
import { SignInPage } from './sign-in-page';
import { StatusBar } from './status-bar';
import { rememberTemporaryIn } from './temporary';
import { rememberUsernamesIn } from './usernames';

/** Debounce for filesystem events, which arrive in bursts when a tool rewrites a file. */
const REFRESH_DEBOUNCE_MS = 150;

export function activate(context: vscode.ExtensionContext): void {
  const secrets = new SecretStorageCredentialStore(context.secrets);
  const statusBar = new StatusBar();
  const diagnosticsChannel = vscode.window.createOutputChannel('SFCC Sandbox Switcher');
  context.subscriptions.push(statusBar, diagnosticsChannel);

  rememberTemporaryIn(context.workspaceState);
  rememberUsernamesIn(context.globalState);
  const handEdits = new HandEdits(secrets, () => uploads, () => refresh());
  const uploads: ProphetUploads = new ProphetUploads(undefined, (written) => handEdits.accept(written));

  /** Holds what is not tied to a project: the personal list, and the command for AI tools. */
  const home = userConfigDir();
  refreshConnection(home);
  const aiRequests = new AiRequests(home, {
    read: readSession,
    refresh: () => refresh(),
    secrets,
    uploads,
  });
  context.subscriptions.push(aiRequests, uploads);

  let session: Session = { kind: 'none' };
  let refreshTimer: NodeJS.Timeout | undefined;
  /** Say each thing once, not on every refresh. */
  const warnedAbout = new Set<string>();

  const refresh = (): void => {
    session = readSession();
    statusBar.render(session);
    fileChanges.follow(personalListPath(), [
      ...('file' in session ? [session.file] : []),
      ...(session.kind === 'ready' ? [projectSandboxListPath(session.projectDir)] : []),
    ]);
    warnAboutExposure(session, warnedAbout);
    warnAboutMismatch(session, warnedAbout);
    aiRequests.update(session);
    askOneThing();
    void uploads.notice(session);
    void handEdits.notice(session);
    void page.update();
    checkExpiry();
  };

  /** One question per window, so a new installation is not greeted with a pile of them. */
  let asked = false;
  const askOneThing = (): void => {
    if (asked) {
      return;
    }
    asked = offerImport(session, context.workspaceState);
    if (!asked && session.kind === 'ready' && session.sandboxes.length > 1) {
      asked = true;
      void offerAiTools(session, home, context.globalState).then(refresh);
    }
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
  const fileChanges = new FileChanges(scheduleRefresh);
  context.subscriptions.push(watcher, fileChanges);

  context.subscriptions.push(
    // The indicator follows the active editor in a multi-root workspace (see session.ts).
    vscode.window.onDidChangeActiveTextEditor(scheduleRefresh),
    vscode.workspace.onDidChangeWorkspaceFolders(scheduleRefresh),
    // Coming back to the window is when somebody looks at the status bar and believes it.
    vscode.window.onDidChangeWindowState((change) => {
      if (change.focused) {
        scheduleRefresh();
      }
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('sfccSandboxSwitcher')) {
        // Placement changes need the item rebuilt, not just re-rendered.
        statusBar.applyConfiguration();
        refresh();
      }
      if (event.affectsConfiguration('extension.prophet.upload.enabled')) {
        void uploads.watch(readSession);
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
      home,
      memory: context.globalState,
      diagnosticsChannel,
      // Read from the host rather than hardcoded, so a rename or a fork reports itself
      // honestly in diagnostics.
      extensionVersion:
        (context.extension?.packageJSON as { version?: string } | undefined)?.version ?? 'unknown',
    }),
  );

  refresh();
  // Prophet starts uploading as soon as a window opens, when it is set to.
  void uploads.watch(readSession);
  uploads.attend(readSession);
}

export function deactivate(): void {
  // Nothing to tear down: every disposable is registered on the extension context.
}
