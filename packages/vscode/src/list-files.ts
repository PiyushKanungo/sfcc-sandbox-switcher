/**
 * Which file a sandbox list lives in.
 *
 * Kept in one place because getting it wrong is silent: writing an edit to the wrong file
 * leaves the entry apparently unchanged, and writing a new list somewhere the loader does not
 * look means it is never read again.
 */

import {
  type Sandbox,
  projectSandboxListPath,
  userSandboxListPath,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { type Session, configuredUserListPath } from './session';

/** The personal list: wherever the user chose, else the default under the home directory. */
export function personalListPath(): string {
  return configuredUserListPath() ?? userSandboxListPath();
}

/** The file an existing entry came from, so a change is written back where it belongs. */
export function listFileFor(sandbox: Sandbox, session: Session & { kind: 'ready' }): string {
  return sandbox.source === 'project'
    ? projectSandboxListPath(session.projectDir)
    : personalListPath();
}

interface DestinationItem extends vscode.QuickPickItem {
  file?: string;
  choose?: true;
}

/**
 * Ask which list file to write a new entry to.
 *
 * Three answers, because the two obvious ones do not cover everybody: some people keep their
 * personal list on a synced drive, or alongside other tooling config. Choosing a custom
 * location also records it in settings — a list written somewhere the extension does not read
 * would silently vanish, which is worse than not offering the choice at all.
 */
export async function chooseListFile(
  session: Session & { kind: 'ready' },
  title: string,
): Promise<string | undefined> {
  const configured = configuredUserListPath();
  const personal = personalListPath();

  const items: DestinationItem[] = [
    {
      label: '$(person) Personal',
      detail:
        configured === undefined
          ? 'Your home directory — available in every project'
          : `Your chosen location — ${configured}`,
      file: personal,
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
    defaultUri: vscode.Uri.file(personal),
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
