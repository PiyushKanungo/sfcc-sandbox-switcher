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

  // Each row answers the two questions somebody actually has: where does this live, and who
  // else will see it. Naming the places without saying what follows from them left the choice
  // to guesswork, and the wrong guess is the one that puts a new file in a team's repository.
  const items: DestinationItem[] = [
    {
      label: '$(person) Personal',
      description: 'every project',
      detail:
        configured === undefined
          ? 'Kept in your home folder. Appears in every project on this machine, and only for you'
          : `Kept at ${configured}. Appears in every project on this machine, and only for you`,
      file: personal,
    },
    {
      label: '$(folder) This project',
      description: 'this project only',
      detail:
        'Kept beside dw.json. Only this project shows it — commit it to share with your team, ' +
        'or it will sit in your source-control changes',
      file: projectSandboxListPath(session.projectDir),
    },
    {
      label: '$(file-directory) Somewhere else…',
      description: 'a path you choose',
      detail: 'Replaces the personal location — for a home directory on a network share, say',
      choose: true,
    },
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title,
    placeHolder: 'Who should see these sandboxes?',
    matchOnDescription: true,
    matchOnDetail: true,
  });
  if (picked === undefined) {
    return undefined;
  }
  if (picked.choose !== true) {
    return picked.file;
  }

  const chosen = await vscode.window.showSaveDialog({
    title: 'Where should your personal sandbox list be kept?',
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
