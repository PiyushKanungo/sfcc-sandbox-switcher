/**
 * Which file a sandbox list lives in.
 *
 * Kept in one place because getting it wrong is silent: writing an edit to the wrong file
 * leaves the entry apparently unchanged, and writing a new list somewhere the loader does not
 * look means it is never read again.
 */

import {
  type Sandbox,
  addSandbox,
  loadSandboxListFile,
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
  file: string;
  /** Set on the personal row, whose location can be changed from the row itself. */
  personal?: true;
}

/**
 * Change where the personal list is kept, from the row that describes it.
 *
 * A third "somewhere else" row was the wrong shape: it read as a third destination while
 * actually *replacing* the personal one, so sandboxes already saved there stopped appearing
 * with nothing said. Two rows, and relocating is a property of the personal one — which is
 * what it is.
 */
const RELOCATE_BUTTON: vscode.QuickInputButton = {
  iconPath: new vscode.ThemeIcon('gear'),
  tooltip: 'Change where your personal list is kept',
};

/**
 * Ask where the personal list should live, and take its contents with it.
 *
 * Moving the entries is offered rather than assumed, but it is offered: a relocation that
 * silently leaves your sandboxes behind is the same class of failure as a write nothing ever
 * reads — everything still on disk, and none of it visible.
 *
 * @returns the new path, or undefined if the user backed out.
 */
async function relocatePersonalList(): Promise<string | undefined> {
  const current = personalListPath();

  const chosen = await vscode.window.showSaveDialog({
    title: 'Where should your personal sandbox list be kept?',
    defaultUri: vscode.Uri.file(current),
    filters: { JSON: ['json'] },
    saveLabel: 'Use this location',
  });
  if (chosen === undefined || chosen.fsPath === current) {
    return undefined;
  }

  const existing = loadSandboxListFile(current, 'user').sandboxes;
  if (existing.length > 0) {
    const choice = await vscode.window.showInformationMessage(
      existing.length === 1
        ? 'Your personal list has 1 sandbox. Move it to the new location?'
        : `Your personal list has ${existing.length} sandboxes. Move them to the new location?`,
      'Move them',
      'Start empty',
    );
    if (choice === undefined) {
      return undefined;
    }
    if (choice === 'Move them') {
      try {
        for (const sandbox of existing) {
          addSandbox(chosen.fsPath, {
            id: sandbox.id,
            hostname: sandbox.hostname,
            ...(sandbox.label === undefined ? {} : { label: sandbox.label }),
            ...(sandbox.codeVersion === undefined ? {} : { codeVersion: sandbox.codeVersion }),
            ...(sandbox.username === undefined ? {} : { username: sandbox.username }),
            ...(sandbox.aliases === undefined ? {} : { aliases: sandbox.aliases }),
            ...(sandbox.protected ? { protected: true } : {}),
          });
        }
      } catch (error) {
        void vscode.window.showErrorMessage(
          `Could not move your personal list: ${(error as Error).message}`,
        );
        return undefined;
      }
    }
  }

  // Recorded, or the list is written once and never read again.
  await vscode.workspace
    .getConfiguration('sfccSandboxSwitcher')
    .update('sandboxListPath', chosen.fsPath, vscode.ConfigurationTarget.Global);

  // The old file is left alone rather than deleted: nothing here is worth destroying, and a
  // copy somebody can still open is the difference between a move and a loss.
  return chosen.fsPath;
}

/**
 * Ask which list file to write a new entry to.
 *
 * Two rows, because there are two answers: everything on this machine, or this project. The
 * personal row carries a button for changing where it lives, since that is a property of that
 * answer rather than a third one.
 *
 * @returns the file to write to, or undefined if the user backed out.
 */
export async function chooseListFile(
  session: Session & { kind: 'ready' },
  title: string,
): Promise<string | undefined> {
  const picker = vscode.window.createQuickPick<DestinationItem>();
  picker.title = title;
  picker.placeholder = 'Who should see these sandboxes?';
  picker.matchOnDescription = true;
  picker.matchOnDetail = true;

  // Each row answers the two questions somebody actually has: where does this live, and who
  // else will see it. Naming the places without saying what follows from them left the choice
  // to guesswork, and the wrong guess is the one that puts a new file in a team's repository.
  const render = (): void => {
    const configured = configuredUserListPath();
    picker.items = [
      {
        label: '$(person) Personal',
        description: 'every project',
        detail:
          configured === undefined
            ? 'Kept in your home folder. Appears in every project on this machine, and only for you'
            : `Kept at ${configured}. Appears in every project on this machine, and only for you`,
        file: personalListPath(),
        personal: true,
        buttons: [RELOCATE_BUTTON],
      },
      {
        label: '$(folder) This project',
        description: 'this project only',
        detail:
          'Kept beside dw.json. Only this project shows it — commit it to share with your team, ' +
          'or it will sit in your source-control changes',
        file: projectSandboxListPath(session.projectDir),
      },
    ];
  };
  render();

  try {
    return await new Promise<string | undefined>((resolve) => {
      picker.onDidAccept(() => {
        const selected = picker.selectedItems[0];
        resolve(selected?.file);
        picker.hide();
      });

      picker.onDidTriggerItemButton(async (event) => {
        if (event.item.personal !== true) {
          return;
        }

        const moved = await relocatePersonalList();
        if (moved === undefined) {
          // Backing out of the location dialog leaves the question on screen rather than
          // abandoning whatever the caller was in the middle of.
          render();
          return;
        }

        // Choosing where Personal lives is choosing Personal, so there is nothing left to ask.
        vscode.window.setStatusBarMessage('$(check) Personal list moved', 4000);
        resolve(moved);
        picker.hide();
      });

      picker.onDidHide(() => resolve(undefined));
      picker.show();
    });
  } finally {
    picker.dispose();
  }
}

