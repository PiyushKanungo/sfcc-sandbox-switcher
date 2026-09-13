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
  addLocalExclude,
  addSandbox,
  checkGitExposure,
  loadSandboxes,
  projectSandboxListPath,
  normalizeHostname,
  shortenHostname,
} from '@dw-json-manager/core';
import * as fs from 'fs';
import * as vscode from 'vscode';
import { chooseListFile } from './list-files';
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
export async function saveActiveSandbox(session: Session & { kind: 'ready' }): Promise<void> {
  const hostname = session.hostname;
  if (hostname === undefined) {
    return;
  }

  const id = await vscode.window.showInputBox({
    title: `Save ${shortenHostname(hostname)} — short name  ·  step 1 of 2`,
    prompt: 'A short name for this sandbox, e.g. "dev" or "staging".',
    placeHolder: 'dev',
    value: ON_DEMAND_PREFIX.exec(hostname)?.[1] ?? '',
    validateInput: validateId,
  });
  if (id === undefined || id.trim() === '') {
    return;
  }

  const destination = await chooseListFile(
    session,
    `Save ${shortenHostname(hostname)} — where should it be saved?  ·  step 2 of 2`,
  );
  if (destination === undefined) {
    return;
  }

  const username = typeof session.dwJson.username === 'string' ? session.dwJson.username : '';
  const isNewFile = !fs.existsSync(destination);
  try {
    addSandbox(destination, { id, hostname, ...(username === '' ? {} : { username }) });
    confirmSaved(id, id, destination, session, isNewFile);
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not add sandbox: ${(error as Error).message}`);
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
  // Adopted rather than asked for when dw.json already has one, which is the common case —
  // the switch flow falls back to exactly this value anyway, so asking changes nothing.
  const knownUsername =
    typeof session.dwJson.username === 'string' && session.dwJson.username !== ''
      ? session.dwJson.username
      : undefined;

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
      prompt: 'Business Manager username. Leave blank to be asked on the first switch.',
      placeHolder: 'first.last@example.com',
    });
    if (entered === undefined) {
      return;
    }
    username = entered;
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

  const isNewFile = !fs.existsSync(destination);
  try {
    addSandbox(destination, {
      ...(aliases === undefined ? {} : { aliases }),
      id,
      hostname,
      ...(label === '' ? {} : { label }),
      ...(username === '' ? {} : { username }),
      ...(codeVersion === '' ? {} : { codeVersion }),
      ...(protectedChoice.value ? { protected: true } : {}),
    });

    confirmSaved(id, label === '' ? id : label, destination, session, isNewFile);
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
  /** True when this add created the list file, which is when the git question is worth asking. */
  isNewFile: boolean,
): void {
  const userListPath = configuredUserListPath();
  const reloaded = loadSandboxes({
    projectDir: session.projectDir,
    ...(userListPath === undefined ? {} : { userListPath }),
  });

  if (reloaded.sandboxes.some((sandbox) => sandbox.id === id)) {
    vscode.window.setStatusBarMessage(`$(check) Added ${displayName}`, 4000);
    if (isNewFile) {
      void offerToExcludeList(destination, session);
    }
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
 * Offer to keep a project list out of the developer's source control.
 *
 * A project list is meant to be committed — that is the point of it. But a developer is often
 * the first person on their team to try this, and until the team adopts it, the file they just
 * created is an untracked file in everybody's changes: nagging, easy to commit by accident,
 * and awkward to explain in a review.
 *
 * Git already has the right place for "hide this in my clone only": `.git/info/exclude`, which
 * is never shared. Offering that beats the alternatives — editing `.gitignore` would change a
 * file the team pulls, and telling nobody leaves them to find the trick themselves.
 *
 * Asked when the file is created, and then never again — answering "leave it visible" left
 * the file exposed, so asking whenever it was exposed meant asking on every single add. Only
 * for a project list, only inside a repository, and only when nothing already covers the
 * file. Committing it stays the default: this is the button, not the behaviour.
 */
async function offerToExcludeList(
  destination: string,
  session: Session & { kind: 'ready' },
): Promise<void> {
  if (destination !== projectSandboxListPath(session.projectDir)) {
    return;
  }

  const exposure = checkGitExposure(destination);
  if (exposure.kind !== 'exposed') {
    return;
  }

  // Says what it will do, not just what it will achieve. Somebody careful about their
  // repository deserves to know which file is about to be written before they agree, and
  // that the one their team pulls is not it.
  const choice = await vscode.window.showInformationMessage(
    'sandboxes.json will show up in your source control. Adding it to .git/info/exclude ' +
      'keeps it out of your changes — that file is private to your clone, and .gitignore is ' +
      'left alone.',
    'Add the exclude rule for me locally',
    'Leave it visible in my changes',
  );
  if (choice !== 'Add the exclude rule for me locally') {
    return;
  }

  try {
    addLocalExclude(exposure.repositoryRoot, 'sandboxes.json');
    vscode.window.setStatusBarMessage(
      '$(check) Added sandboxes.json to .git/info/exclude',
      4000,
    );
  } catch (error) {
    void vscode.window.showErrorMessage(
      `Could not update .git/info/exclude: ${(error as Error).message}`,
    );
  }
}
