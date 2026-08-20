/**
 * SFCC Sandbox Switcher — extension entry point.
 *
 * Takes no privileged action of any kind: no child process, no native module, no elevation,
 * no network call. That is what lets it work on a managed corporate laptop where EDR,
 * AppLocker or PowerShell Constrained Language Mode would block a tool that shells out
 * (PRD §7.1).
 */

import {
  addSandbox,
  businessManagerUrl,
  credentialAccount,
  normalizeHostname,
  removeSandbox,
  projectSandboxListPath,
  userSandboxListPath,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { showDiagnostics } from './diagnostics';
import { editSandbox, editSandboxEntry } from './edit-sandbox';
import { SecretStorageCredentialStore } from './secret-storage';
import { type Session, configuredUserListPath, readSession } from './session';
import { StatusBar } from './status-bar';
import { pickTarget, switchTo } from './switch';

/** Debounce for filesystem events, which arrive in bursts when a tool rewrites a file. */
const REFRESH_DEBOUNCE_MS = 150;

export function activate(context: vscode.ExtensionContext): void {
  const secrets = new SecretStorageCredentialStore(context.secrets);
  const statusBar = new StatusBar();
  const diagnosticsChannel = vscode.window.createOutputChannel('SFCC Sandbox Switcher');
  context.subscriptions.push(statusBar, diagnosticsChannel);

  let session: Session = { kind: 'none' };
  let refreshTimer: NodeJS.Timeout | undefined;
  /** Warn about a committable dw.json once per file, not on every refresh. */
  const warnedAbout = new Set<string>();

  const refresh = (): void => {
    session = readSession();
    statusBar.render(session);
    warnAboutExposure(session, warnedAbout);
  };

  const scheduleRefresh = (): void => {
    if (refreshTimer !== undefined) {
      clearTimeout(refreshTimer);
    }
    refreshTimer = setTimeout(refresh, REFRESH_DEBOUNCE_MS);
  };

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
      case 'unreadable':
        void vscode.window.showErrorMessage(session.message);
        return undefined;
      case 'none':
        void vscode.window.showInformationMessage(
          'No dw.json found in this workspace. Create one to use the sandbox switcher.',
        );
        return undefined;
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('sfccSandboxSwitcher.switch', async () => {
      const ready = requireReady();
      if (ready === undefined) {
        return;
      }

      reportListProblems(ready);

      const choice = await pickTarget(ready);
      if (choice === undefined) {
        return;
      }
      if (choice.kind === 'add') {
        await runAddSandbox(ready);
        refresh();
        return;
      }
      if (choice.kind === 'edit') {
        // Straight to the fields — they clicked the pencil on a specific row.
        await editSandboxEntry(choice.sandbox, ready);
        refresh();
        return;
      }

      try {
        const target = await switchTo(choice.target, ready, secrets);
        if (target !== undefined) {
          vscode.window.setStatusBarMessage(`$(check) Switched to ${target}`, 4000);
        }
      } catch (error) {
        void vscode.window.showErrorMessage(`Could not switch sandbox: ${(error as Error).message}`);
      }

      refresh();
    }),

    vscode.commands.registerCommand('sfccSandboxSwitcher.addSandbox', async () => {
      const ready = requireReady();
      if (ready !== undefined) {
        await runAddSandbox(ready);
        refresh();
      }
    }),

    vscode.commands.registerCommand('sfccSandboxSwitcher.editSandbox', async () => {
      const ready = requireReady();
      if (ready !== undefined && (await editSandbox(ready))) {
        refresh();
      }
    }),

    vscode.commands.registerCommand('sfccSandboxSwitcher.removeSandbox', async () => {
      const ready = requireReady();
      if (ready === undefined) {
        return;
      }
      if (ready.sandboxes.length === 0) {
        void vscode.window.showInformationMessage('There are no sandboxes to remove.');
        return;
      }

      const picked = await vscode.window.showQuickPick(
        ready.sandboxes.map((sandbox) => ({
          label: sandbox.label ?? sandbox.id,
          description: sandbox.hostname,
          detail: sandbox.source === 'user' ? 'Personal list' : 'Project list',
          sandbox,
        })),
        { title: 'Remove a sandbox', placeHolder: 'This only removes the entry, not the instance' },
      );
      if (picked === undefined) {
        return;
      }

      const file =
        picked.sandbox.source === 'user'
          ? configuredUserListPath() ?? userSandboxListPath()
          : projectSandboxListPath(ready.projectDir);

      try {
        const removed = removeSandbox(file, picked.sandbox.id);
        if (!removed) {
          void vscode.window.showWarningMessage(`"${picked.sandbox.id}" was not found in ${file}.`);
        }
      } catch (error) {
        void vscode.window.showErrorMessage(`Could not remove sandbox: ${(error as Error).message}`);
      }

      refresh();
    }),

    vscode.commands.registerCommand('sfccSandboxSwitcher.openBusinessManager', async () => {
      const ready = requireReady();
      if (ready?.hostname === undefined) {
        void vscode.window.showInformationMessage('No active sandbox to open.');
        return;
      }
      await vscode.env.openExternal(vscode.Uri.parse(businessManagerUrl(ready.hostname)));
    }),

    vscode.commands.registerCommand('sfccSandboxSwitcher.clearCredential', async () => {
      const ready = requireReady();
      if (ready?.hostname === undefined) {
        return;
      }

      const username = ready.active?.username ?? ready.dwJson.username;
      if (typeof username !== 'string' || username === '') {
        void vscode.window.showInformationMessage('No username is configured for this instance.');
        return;
      }

      await secrets.delete(credentialAccount(username, ready.hostname));
      void vscode.window.showInformationMessage(
        `Removed the stored password for ${username} on ${ready.hostname}.`,
      );
    }),

    vscode.commands.registerCommand('sfccSandboxSwitcher.showDiagnostics', async () => {
      refresh();
      const version =
        (vscode.extensions.getExtension('piyushkanungo.sfcc-sandbox-switcher')?.packageJSON as
          | { version?: string }
          | undefined)?.version ?? 'unknown';
      await showDiagnostics(diagnosticsChannel, session, secrets, version);
    }),
  );

  refresh();
}

/**
 * Ask which list file to write to.
 *
 * Three answers, because the two obvious ones do not cover everybody: some people keep their
 * personal list on a synced drive, or alongside other tooling config. Choosing a custom
 * location also records it in settings — a list written somewhere the extension does not read
 * would silently vanish, which is worse than not offering the choice at all.
 */
async function chooseListFile(
  session: Session & { kind: 'ready' },
  title: string,
): Promise<string | undefined> {
  const configured = configuredUserListPath();
  const personalPath = configured ?? userSandboxListPath();

  interface DestinationItem extends vscode.QuickPickItem {
    file?: string;
    choose?: true;
  }

  const items: DestinationItem[] = [
    {
      label: '$(person) Personal',
      detail: configured === undefined
        ? 'Your home directory — available in every project'
        : `Your chosen location — ${configured}`,
      file: personalPath,
    },
    {
      label: '$(folder) This project',
      detail: 'Next to dw.json — commit it to share with your team',
      file: projectSandboxListPath(session.projectDir),
    },
    {
      label: '$(file-directory) Choose a location…',
      detail: 'Pick where to keep your personal list, and remember it',
      choose: true,
    },
  ];

  const picked = await vscode.window.showQuickPick(items, { title });
  if (picked === undefined) {
    return undefined;
  }
  if (picked.choose !== true) {
    return picked.file;
  }

  const chosen = await vscode.window.showSaveDialog({
    title: 'Where should your sandbox list be kept?',
    defaultUri: vscode.Uri.file(personalPath),
    filters: { JSON: ['json'] },
    saveLabel: 'Use this location',
  });
  if (chosen === undefined) {
    return undefined;
  }

  // Record it, or the list is written once and never read again.
  await vscode.workspace
    .getConfiguration('sfccSandboxSwitcher')
    .update('sandboxListPath', chosen.fsPath, vscode.ConfigurationTarget.Global);

  return chosen.fsPath;
}

/** Collect the details for a new sandbox and save it to the chosen list (R5). */
async function runAddSandbox(session: Session & { kind: 'ready' }): Promise<void> {
  // Step 1 of 6. The steps are numbered in the titles because this is a long prompt chain
  // and there is no other progress indication.
  const hostnameInput = await vscode.window.showInputBox({
    title: 'Add sandbox (1/6) — address',
    prompt:
      'The sandbox address, e.g. "dev-example.demandware.net". ' +
      'On-demand sandboxes can be entered as just "abcd-001". You will choose a short name next.',
    placeHolder: 'dev-example.demandware.net',
    validateInput: (value) => {
      if (value.trim() === '') {
        return 'Enter the sandbox address.';
      }
      try {
        normalizeHostname(value);
        return undefined;
      } catch (error) {
        // Safe to surface: the message never quotes the value (R13).
        return (error as Error).message;
      }
    },
  });
  if (hostnameInput === undefined) {
    return;
  }

  const hostname = normalizeHostname(hostnameInput);

  const id = await vscode.window.showInputBox({
    title: 'Add sandbox (2/6) — short name',
    prompt: 'A short name for this sandbox, e.g. "dev" or "staging". Used to identify it in your list.',
    placeHolder: 'dev',
    value: /^([a-z0-9]+-[0-9]+)\./.exec(hostname)?.[1] ?? '',
    validateInput: (value) => {
      if (value.trim() === '') {
        return 'Enter a short name.';
      }
      return /^[A-Za-z0-9._-]+$/.test(value)
        ? undefined
        : 'Use only letters, digits, dot, dash and underscore.';
    },
  });
  if (id === undefined) {
    return;
  }

  const label = await vscode.window.showInputBox({
    title: 'Add sandbox (3/6) — label (optional)',
    prompt: 'Shown in the picker. Press Enter to skip and use the short name.',
    placeHolder: 'My dev sandbox',
  });
  if (label === undefined) {
    return;
  }

  const username = await vscode.window.showInputBox({
    title: 'Add sandbox (4/6) — username (optional)',
    prompt: 'Business Manager username. Press Enter to keep the suggestion.',
    value: typeof session.dwJson.username === 'string' ? session.dwJson.username : '',
  });
  if (username === undefined) {
    return;
  }

  // Deliberately not pre-filled. The code version is the developer's call, not a property of
  // which sandbox you are pointed at, and silently changing it on a switch would be the same
  // class of surprise this tool exists to prevent. Left blank, dw.json's code-version is never
  // touched; set it only for an instance that genuinely needs a different one.
  const codeVersion = await vscode.window.showInputBox({
    title: 'Add sandbox (5/6) — code version (optional)',
    prompt:
      'Leave blank to keep whatever code version dw.json already has. ' +
      'Set one only if this sandbox needs a different code version.',
    placeHolder: 'usually leave blank',
  });
  if (codeVersion === undefined) {
    return;
  }

  const protectedChoice = await vscode.window.showQuickPick(
    [
      { label: 'No', detail: 'Switch without confirmation', value: false },
      {
        label: 'Yes — protected',
        detail: 'Ask for confirmation before switching here. Use for shared instances.',
        value: true,
      },
    ],
    { title: 'Add sandbox (6/6) — is this shared with other people?' },
  );
  if (protectedChoice === undefined) {
    return;
  }

  const destination = await chooseListFile(session, 'Add sandbox — where should it be saved?');
  if (destination === undefined) {
    return;
  }

  try {
    addSandbox(destination, {
      id,
      hostname,
      ...(label === '' ? {} : { label }),
      ...(username === '' ? {} : { username }),
      ...(codeVersion === '' ? {} : { codeVersion }),
      ...(protectedChoice.value ? { protected: true } : {}),
    });
    vscode.window.setStatusBarMessage(`$(check) Added ${label === '' ? id : label}`, 4000);
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not add sandbox: ${(error as Error).message}`);
  }
}

/** Surface sandbox list problems when the user opens the picker, rather than as startup noise. */
function reportListProblems(session: Session & { kind: 'ready' }): void {
  if (session.problems.length === 0) {
    return;
  }
  void vscode.window.showWarningMessage(
    `Some sandbox entries were skipped: ${session.problems.join(' ')}`,
  );
}

/**
 * Warn when `dw.json` can be committed (R14, A12).
 *
 * `dw.json` necessarily holds the password in plaintext, so a committed connection file is
 * the realistic way a credential becomes public — and it is the one exposure the extension
 * cannot fix on the user's behalf. Warned once per file per session, since a repeat popup
 * teaches people to dismiss it without reading.
 */
function warnAboutExposure(session: Session, warnedAbout: Set<string>): void {
  if (session.kind !== 'ready' || session.exposure.kind !== 'exposed') {
    return;
  }
  if (
    vscode.workspace
      .getConfiguration('sfccSandboxSwitcher')
      .get<boolean>('warnWhenDwJsonIsCommittable') === false
  ) {
    return;
  }
  if (warnedAbout.has(session.file)) {
    return;
  }
  warnedAbout.add(session.file);

  void vscode.window
    .showWarningMessage(
      'dw.json holds your Business Manager password in plaintext and is not covered by .gitignore.',
      'Add to .gitignore',
      'Show me',
    )
    .then(async (choice) => {
      if (choice === 'Add to .gitignore') {
        await appendToGitignore(session.exposure.kind === 'exposed' ? session.exposure.repositoryRoot : '');
      } else if (choice === 'Show me') {
        await vscode.window.showTextDocument(vscode.Uri.file(session.file));
      }
    });
}

/** Append a `dw.json` rule to the repository's .gitignore, creating it if needed. */
async function appendToGitignore(repositoryRoot: string): Promise<void> {
  if (repositoryRoot === '') {
    return;
  }

  const uri = vscode.Uri.file(`${repositoryRoot}/.gitignore`);
  let existing = '';
  try {
    existing = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
  } catch {
    // No .gitignore yet; one will be created.
  }

  const needsNewline = existing !== '' && !existing.endsWith('\n');
  const addition = `${needsNewline ? '\n' : ''}\n# SFCC connection file — contains a plaintext password\ndw.json\n`;

  try {
    await vscode.workspace.fs.writeFile(uri, Buffer.from(existing + addition, 'utf8'));
    void vscode.window.showInformationMessage('Added dw.json to .gitignore.');
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not update .gitignore: ${(error as Error).message}`);
  }
}

export function deactivate(): void {
  // Nothing to tear down: every disposable is registered on the extension context.
}
