/**
 * Adding a sandbox to a list (R5).
 *
 * A numbered prompt chain, because VS Code gives no other progress indication and an
 * unnumbered run of boxes feels like it will never end. The count includes the destination:
 * it used to promise six and then ask a seventh, which is the one thing a progress indicator
 * must not do.
 *
 * There is also a two-question path, `saveActiveSandbox`, for the case that matters most: a
 * developer opening a project whose `dw.json` already points somewhere, with nothing saved
 * yet. Everything the long chain asks for is either already in `dw.json` or optional, so
 * asking six questions to record a hostname the extension is displaying in the status bar is
 * ceremony. The pencil fills in the rest later, for the people who want it.
 */

import {
  type ConfigEntry,
  addLocalExclude,
  addSandbox,
  checkGitExposure,
  loadSandboxes,
  normalizeHostname,
  readConfigEntries,
  readTopLevelOnly,
  shortenHostname,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { chooseListFile, type Destination, isShared } from './list-files';
import { promptForAliases } from './storefronts';
import { type Session, configuredUserListPath } from './session';

/** On-demand hosts carry a sensible default short name in their first label. */
const ON_DEMAND_PREFIX = /^([a-z0-9]+-[0-9]+)\./;

/** Shared with the edit flow, which asks the identical question. */
export const PROTECTED_DETAIL = 'Ask for confirmation before switching here';

/**
 * Save the instance `dw.json` already points at, in two questions.
 *
 * The address and username are read from the file rather than asked for — the extension is
 * displaying both in the status bar while it asks, so asking is theatre. A short name is
 * genuinely the developer's to choose, and where the entry is saved decides whether their
 * team sees it, so those two are asked.
 */
export async function saveActiveSandbox(
  session: Session & { kind: 'ready' },
  // Whatever else the file knows about it. Asking for a name that is already written there
  // would be theatre, and a separate upload address is lost at the next switch.
  written: ConfigEntry | undefined = [
    readTopLevelOnly(session.dwJson),
    ...readConfigEntries(session.dwJson),
  ].find((entry) => entry?.hostname === session.hostname),
): Promise<boolean> {
  const hostname = written?.hostname ?? session.hostname;
  if (hostname === undefined) {
    return false;
  }
  const name = written?.name;
  const username = written?.username ?? session.username;
  const codeVersion =
    hostname === session.hostname ? session.codeVersion : written?.codeVersion;

  const id = await vscode.window.showInputBox({
    title: `Save ${shortenHostname(hostname)} — short name  ·  step 1 of 2`,
    prompt: 'A short name for this sandbox, e.g. "dev" or "staging".',
    placeHolder: 'dev',
    value:
      name !== undefined && validateId(name) === undefined
        ? name
        : (ON_DEMAND_PREFIX.exec(hostname)?.[1] ?? ''),
    validateInput: validateId,
  });
  if (id === undefined || id.trim() === '') {
    return false;
  }

  const destination = await chooseListFile(
    session,
    `Save ${shortenHostname(hostname)} — where should it be saved?  ·  step 2 of 2`,
  );
  if (destination === undefined) {
    return false;
  }

  try {
    addSandbox(destination.file, {
      id,
      hostname,
      ...(username === undefined || isShared(destination.file, session) ? {} : { username }),
      // It would otherwise be lost at the next switch. Not put in front of a whole team unasked.
      ...(codeVersion === undefined || isShared(destination.file, session)
        ? {}
        : { codeVersion }),
      ...(written?.webdavHostname === undefined
        ? {}
        : { webdavHostname: written.webdavHostname }),
    });
    applySourceControlChoice(destination);
    confirmSaved(id, id, destination.file, session);
    return true;
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not add sandbox: ${(error as Error).message}`);
    return false;
  }
}

/** The short name is the entry's key, so it has to survive being read back out of the file. */
function validateId(value: string): string | undefined {
  if (value.trim() === '') {
    return 'Enter a short name.';
  }
  return /^[A-Za-z0-9._-]+$/.test(value)
    ? undefined
    : 'A short name may only contain letters, digits, dot, dash and underscore.';
}

/** Collect the details for a new sandbox and save it to the chosen list. */
export async function runAddSandbox(session: Session & { kind: 'ready' }): Promise<void> {
  // Not asked for when dw.json already has one: the first switch asks, with that one suggested.
  const knownUsername = session.username;

  // Spelled out rather than "1/6", which reads as though it were counting sandboxes rather
  // than questions. The destination is one of them.
  // Asked only when the project has sites, because an alias is entered against one.
  const canAlias = session.sites.length > 0;
  const total = (knownUsername === undefined ? 7 : 6) + (canAlias ? 1 : 0);
  let step = 0;
  const stepTitle = (name: string): string => {
    step += 1;
    return `Add sandbox — ${name}  ·  step ${step} of ${total}`;
  };

  const hostnameInput = await vscode.window.showInputBox({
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
  });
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
    validateInput: validateId,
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

  let username = knownUsername ?? '';
  if (knownUsername === undefined) {
    const entered = await vscode.window.showInputBox({
      title: stepTitle('username (optional)'),
      prompt:
        'Leave blank to be asked on the first switch. In a list shared with your team, everybody ' +
        'would be asked to sign in as this person.',
      placeHolder: 'first.last@example.com',
    });
    if (entered === undefined) {
      return;
    }
    username = entered;
  }

  // Not pre-filled, and not required yet: somebody adding several sandboxes may not know them
  // all. One left blank is asked for on the first switch, when it starts to matter.
  const codeVersion = await vscode.window.showInputBox({
    title: stepTitle('code version (optional)'),
    prompt:
      'The version your code is uploaded to on this sandbox. ' +
      'Leave blank to be asked on the first switch.',
    placeHolder: 'version1',
  });
  if (codeVersion === undefined) {
    return;
  }

  const protectedChoice = await vscode.window.showQuickPick(
    [
      { label: 'No', detail: 'Switch without confirmation', value: false },
      {
        label: 'Yes — protected',
        detail: PROTECTED_DETAIL,
        value: true,
      },
    ],
    { title: stepTitle('is this shared with other people?') },
  );
  if (protectedChoice === undefined) {
    return;
  }

  let aliases: Record<string, string> | undefined;
  if (canAlias) {
    // A list rather than one question: a project with several sites may need an address
    // against several of them, and "Done" ends it — Escape here would abandon every answer
    // already given, which is not what somebody means when they have nothing to add.
    const answer = await promptForAliases(
      { id, hostname, protected: false, source: 'project' },
      session.sites,
      stepTitle('storefront aliases (optional)'),
    );
    if (answer === undefined || answer === 'needs-site') {
      return;
    }
    if (Object.keys(answer).length > 0) {
      aliases = answer;
    }
  }

  const destination = await chooseListFile(session, stepTitle('where should it be saved?'));
  if (destination === undefined) {
    return;
  }

  try {
    addSandbox(destination.file, {
      ...(aliases === undefined ? {} : { aliases }),
      id,
      hostname,
      ...(label === '' ? {} : { label }),
      // One they typed themselves is kept: they were told who would see it. The one of another
      // sandbox is only a guess, so the first switch asks and suggests it.
      ...(username === '' ||
      (knownUsername !== undefined &&
        (hostname !== session.hostname || isShared(destination.file, session)))
        ? {}
        : { username }),
      ...(codeVersion === '' ? {} : { codeVersion }),
      ...(protectedChoice.value ? { protected: true } : {}),
    });

    applySourceControlChoice(destination);
    confirmSaved(id, label === '' ? id : label, destination.file, session);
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

/**
 * Say a list is empty, and offer the thing that fixes it.
 *
 * A statement with no next action is a dead end, and it is shown at exactly the moment the
 * developer went looking for the feature — which is the moment they are most willing to set
 * it up. Lives here rather than beside the other list helpers so that nothing has to import
 * this module lazily to avoid a cycle.
 */
export async function offerToAdd(
  message: string,
  session: Session & { kind: 'ready' },
): Promise<void> {
  const choice = await vscode.window.showInformationMessage(message, 'Add a sandbox…');
  if (choice === 'Add a sandbox…') {
    await runAddSandbox(session);
  }
}

/**
 * Act on what was decided about source control while choosing the destination.
 *
 * Applied after the list is written rather than before, so a failed write leaves no rule
 * behind for a file that does not exist.
 */
function applySourceControlChoice(destination: Destination): void {
  if (destination.excludeFromGit !== true) {
    return;
  }

  const exposure = checkGitExposure(destination.file);
  if (exposure.kind !== 'exposed') {
    return;
  }

  try {
    addLocalExclude(exposure.repositoryRoot, 'sandboxes.json');
    vscode.window.setStatusBarMessage(
      '$(check) sandboxes.json added to .git/info/exclude — it will not appear in Source Control',
      5000,
    );
  } catch (error) {
    void vscode.window.showErrorMessage(
      `Could not update .git/info/exclude: ${(error as Error).message}`,
    );
  }
}
