/**
 * Adding a sandbox to a list (R5).
 *
 * A six-step prompt chain, numbered in the titles because VS Code gives no other progress
 * indication and an unnumbered chain of six boxes feels like it will never end.
 */

import { addSandbox, loadSandboxes, normalizeHostname } from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { chooseListFile } from './list-files';
import { type Session, configuredUserListPath } from './session';

/** On-demand hosts carry a sensible default short name in their first label. */
const ON_DEMAND_PREFIX = /^([a-z0-9]+-[0-9]+)\./;

/** Values already known, so the user is not asked for them again. */
export interface AddSandboxSeed {
  hostname?: string;
  username?: string;
}

/**
 * Collect the details for a new sandbox and save it to the chosen list.
 *
 * A seed lets the caller skip what it already knows — after switching to a typed address,
 * asking for that address again would be asking the user to repeat themselves.
 */
export async function runAddSandbox(
  session: Session & { kind: 'ready' },
  seed: AddSandboxSeed = {},
): Promise<void> {
  // Spelled out rather than "1/6", which reads as though it were counting sandboxes rather
  // than questions. The total counts what will actually be asked, so a flow seeded with an
  // address from the picker says "of 5" instead of opening at step 2 of 6.
  const total = seed.hostname === undefined ? 6 : 5;
  let step = 0;
  const stepTitle = (name: string): string => {
    step += 1;
    return `Add sandbox — ${name}  ·  step ${step} of ${total}`;
  };

  const hostnameInput =
    seed.hostname ??
    (await vscode.window.showInputBox({
    title: stepTitle('address'),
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
    }));
  if (hostnameInput === undefined) {
    return;
  }

  const hostname = normalizeHostname(hostnameInput);

  const id = await vscode.window.showInputBox({
    title: stepTitle('short name'),
    prompt:
      'A short name for this sandbox, e.g. "dev" or "staging". Used to identify it in your list.',
    placeHolder: 'dev',
    value: ON_DEMAND_PREFIX.exec(hostname)?.[1] ?? '',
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
    title: stepTitle('label (optional)'),
    prompt: 'Shown in the picker. Press Enter to skip and use the short name.',
    placeHolder: 'My dev sandbox',
  });
  if (label === undefined) {
    return;
  }

  const suggestedUsername =
    seed.username ?? (typeof session.dwJson.username === 'string' ? session.dwJson.username : '');
  const username = await vscode.window.showInputBox({
    title: stepTitle('username (optional)'),
    prompt: 'Business Manager username. Press Enter to keep the suggestion.',
    value: suggestedUsername,
  });
  if (username === undefined) {
    return;
  }

  // Deliberately not pre-filled. The code version is the developer's call, not a property of
  // which sandbox you are pointed at, and silently changing it on a switch would be the same
  // class of surprise this tool exists to prevent. Left blank, dw.json's code-version is never
  // touched; set it only for an instance that genuinely needs a different one.
  const codeVersion = await vscode.window.showInputBox({
    title: stepTitle('code version (optional)'),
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
    { title: stepTitle('is this shared with other people?') },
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

    confirmSaved(id, label === '' ? id : label, destination, session);
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not add sandbox: ${(error as Error).message}`);
  }
}

/**
 * Read the entry back through the loader the picker uses, and say where it went.
 *
 * A write can succeed into a file the list is not read from — a stale configured location, a
 * project directory that is not the one the workspace resolved — and the only symptom is an
 * entry that does not appear, with nothing on screen to explain it. The old confirmation was a
 * four-second status flash naming neither the file nor the outcome, which left a developer who
 * hit this with nothing to go on.
 *
 * So the file is read back the way it will be read in anger. Anything other than "it is there"
 * is reported as a problem, with the path, rather than as success.
 */
function confirmSaved(
  id: string,
  displayName: string,
  destination: string,
  session: Session & { kind: 'ready' },
): void {
  const userListPath = configuredUserListPath();
  const reloaded = loadSandboxes({
    projectDir: session.projectDir,
    ...(userListPath === undefined ? {} : { userListPath }),
  });

  if (reloaded.sandboxes.some((sandbox) => sandbox.id === id)) {
    vscode.window.setStatusBarMessage(`$(check) Added ${displayName}`, 4000);
    return;
  }

  void vscode.window
    .showWarningMessage(
      `"${displayName}" was written to ${destination} but does not appear in your sandbox list. ` +
        'The list may be being read from somewhere else.',
      'Open the file',
      'Show diagnostics',
    )
    .then(async (choice) => {
      if (choice === 'Open the file') {
        await vscode.window.showTextDocument(vscode.Uri.file(destination));
      } else if (choice === 'Show diagnostics') {
        await vscode.commands.executeCommand('sfccSandboxSwitcher.showDiagnostics');
      }
    });
}
