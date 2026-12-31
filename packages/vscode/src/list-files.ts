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
  checkGitExposure,
  loadSandboxListFile,
  projectSandboxListPath,
  userSandboxListPath,
} from '@dw-json-manager/core';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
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
  // A folder, not a gear: the action is picking a place, and a gear reads as "settings".
  iconPath: new vscode.ThemeIcon('folder-opened'),
  tooltip: 'Keep the personal list somewhere else…',
};

/**
 * Shorten a path for a row that has one line to spend on it.
 *
 * The home directory becomes `~`, because the interesting part of a personal list's path is
 * everything after it, and a project list is shown by its folder — which is the name the
 * developer calls the project.
 */
function forDisplay(file: string): string {
  const home = os.homedir();
  if (file.startsWith(home)) {
    return `~${file.slice(home.length)}`;
  }
  return path.join(path.basename(path.dirname(file)), path.basename(file));
}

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
            ...(sandbox.webdavHostname === undefined
              ? {}
              : { webdavHostname: sandbox.webdavHostname }),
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

/** Where a new entry goes, and what was decided about source control on the way. */
export interface Destination {
  file: string;
  /** Set when the developer asked for the new project list to be excluded from git. */
  excludeFromGit?: true;
}

/**
 * Ask, in the flow, what should happen about source control.
 *
 * A follow-up to the destination rather than a notification afterwards. A decision belongs
 * where the person is already looking and already answering; the corner is for telling them
 * something, and this product has already removed one confirmation toast for being easy to
 * miss. Putting a choice in the same corner would have been the same mistake with higher
 * stakes.
 *
 * Only when this will create the file, only inside a repository, and only for a project list
 * — a personal one is in nobody's source control.
 */
async function askAboutSourceControl(
  chosen: DestinationItem,
  session: Session & { kind: 'ready' },
): Promise<Destination | undefined> {
  const project = projectSandboxListPath(session.projectDir);
  if (
    chosen.file !== project ||
    fs.existsSync(project) ||
    checkGitExposure(project).kind !== 'exposed'
  ) {
    return { file: chosen.file };
  }

  const picked = await vscode.window.showQuickPick(
    [
      {
        label: '$(eye-closed) Keep it out of my changes',
        description: 'this clone only',
        detail:
          'Adds sandboxes.json to .git/info/exclude — private to your clone, and .gitignore ' +
          'is left alone',
        exclude: true,
      },
      {
        label: '$(git-commit) Leave it visible',
        description: 'commit it when you like',
        detail: 'sandboxes.json appears in Source Control like any other new file',
        exclude: false,
      },
    ],
    {
      title: 'This project — what about source control?',
      placeHolder: 'Your team may not use this extension yet',
    },
  );
  if (picked === undefined) {
    return undefined;
  }

  return picked.exclude ? { file: chosen.file, excludeFromGit: true } : { file: chosen.file };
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
): Promise<Destination | undefined> {
  const picker = vscode.window.createQuickPick<DestinationItem>();
  picker.title = title;
  picker.placeholder = 'Who should see these sandboxes?';
  picker.matchOnDescription = true;
  picker.matchOnDetail = true;

  // Each row answers the two questions somebody actually has: where does this live, and who
  // else will see it. Naming the places without saying what follows from them left the choice
  // to guesswork, and the wrong guess is the one that puts a new file in a team's repository.
  const render = (): void => {
    picker.items = [
      {
        label: '$(person) Personal',
        description: forDisplay(personalListPath()),
        detail:
          'Every project on this machine, and only you — $(folder-opened) to keep it elsewhere',
        file: personalListPath(),
        personal: true,
        buttons: [RELOCATE_BUTTON],
      },
      {
        label: '$(folder) This project',
        description: forDisplay(projectSandboxListPath(session.projectDir)),
        detail: 'This project only. Shared with your team if you commit it',
        file: projectSandboxListPath(session.projectDir),
      },
    ];
  };
  render();

  try {
    return await new Promise<Destination | undefined>((resolve) => {
      // Closing this picker to ask a follow-up is not the same as the user dismissing it, so
      // the hide handler has to know which is happening or it answers `undefined` first.
      let asking = false;

      picker.onDidAccept(() => {
        const selected = picker.selectedItems[0];
        if (selected === undefined) {
          picker.hide();
          return;
        }
        asking = true;
        picker.hide();
        void askAboutSourceControl(selected, session).then(resolve);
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
        resolve({ file: moved });
        picker.hide();
      });

      picker.onDidHide(() => {
        if (!asking) {
          resolve(undefined);
        }
      });
      picker.show();
    });
  } finally {
    picker.dispose();
  }
}

