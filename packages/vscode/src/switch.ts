/**
 * Switching the active sandbox (R2–R4, R7, R12).
 *
 * The flow is deliberately ordered so that nothing is written until every question has been
 * answered: confirm a protected target, resolve the username, fetch or prompt for the
 * password or key, and only then touch `dw.json`. A half-applied switch would leave the developer
 * pointed somewhere they did not choose, which is the exact failure this product prevents.
 */

import {
  type Sandbox,
  type SandboxChanges,
  type SwitchPatch,
  credentialAccount,
  normalizeHostname,
  prepareSwitch,
  readConfigEntries,
  readTopLevel,
  readTopLevelOnly,
  sandboxLabel,
  shortenHostname,
  updateSandbox,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { saveActiveSandbox } from './add-sandbox';
import {
  askForCodeVersion,
  chosenCodeVersion,
  keepCodeVersion,
  saveCodeVersion,
} from './code-version';
import { listFileFor } from './list-files';
import type { ProphetUploads } from './prophet';
import type { SecretStorageCredentialStore } from './secret-storage';
import { type Session, readSession } from './session';
import { type NewSignIn, askForSignIn, askPasswordOrKey } from './sign-in-actions';
import { type SignInTarget, saveKey, signInFor, signInTargets } from './sign-ins';
import { forgetTemporary, isTemporary, usualUsername } from './temporary';
import {
  askForUsername,
  rememberUsername,
  rememberedUsername,
  usernameWithSignIn,
} from './usernames';

/**
 * A switch an AI tool asked for, through the `sandbox` command.
 *
 * Nothing is typed in for it. The person may be looking at the chat, and a password box that
 * opens by itself is what an attack looks like. The question about a protected sandbox is the
 * exception, and it is asked even when it is turned off for people.
 */
export interface ForAi {
  /** False once the tool has stopped waiting. A switch that late would surprise everybody. */
  stillWanted: () => boolean;
}

/** Why a switch for an AI tool did not happen, worded for the tool to pass on. */
export class NotSwitched extends Error {}

/** A target to switch to: either a configured sandbox or free text the user typed (R4). */
export type SwitchTarget =
  | { kind: 'sandbox'; sandbox: Sandbox }
  | { kind: 'ad-hoc'; hostname: string };

interface QuickPickSandboxItem extends vscode.QuickPickItem {
  target?: SwitchTarget;
  action?: 'add' | 'storefronts' | 'save-active';
  /** Set on rows representing a saved sandbox, so the edit button knows what it belongs to. */
  sandbox?: Sandbox;
}

/**
 * What the user asked for.
 *
 * The picker is the only surface most people will ever use, so everything reachable from it
 * is reachable without knowing the command palette exists — through row buttons rather than
 * extra rows, which would lengthen the list for everyone to serve the occasional case.
 */
export type PickerResult =
  | { kind: 'switch'; target: SwitchTarget }
  | { kind: 'add' }
  /**
   * Save the instance `dw.json` already points at.
   *
   * Offered only when it is not already in the list, which on a first run is every time. The
   * extension is displaying the address while it asks, so making the developer retype it into
   * a six-step form was the worst moment in the product.
   */
  | { kind: 'save-active' }
  /**
   * The shared storefront list.
   *
   * At this level rather than on a row because it is not about one sandbox: every entry in
   * the list uses it. The same reason the password key is in the title bar.
   */
  | { kind: 'storefronts' }
  | { kind: 'edit'; sandbox: Sandbox }
  /** The row's overflow menu: actions that apply to one sandbox. */
  | { kind: 'actions'; sandbox: Sandbox }
  /** The title-bar key: the one action that is not about a single sandbox. */
  | { kind: 'passwords' };

/** Pencil on each row: the common case, one click away. */
const EDIT_BUTTON: vscode.QuickInputButton = {
  iconPath: new vscode.ThemeIcon('edit'),
  tooltip: 'Edit this sandbox',
};

/** Everything else you can do to one sandbox, behind an overflow rather than more rows. */
const ACTIONS_BUTTON: vscode.QuickInputButton = {
  iconPath: new vscode.ThemeIcon('ellipsis'),
  tooltip: 'More actions for this sandbox',
};

/**
 * Passwords and keys, in the title bar rather than on a row.
 *
 * A Business Manager password usually covers several sandboxes, so putting it on a row would
 * misrepresent what it does.
 */
const PASSWORDS_BUTTON: vscode.QuickInputButton = {
  iconPath: new vscode.ThemeIcon('key'),
  tooltip: 'Passwords and keys',
};

/**
 * Show the sandbox picker (R2, R4, R5).
 *
 * Free text is offered as a target the moment it could be one, so pasting a hostname or
 * typing a bare `abcd-002` is a first-class way to switch, not a fallback.
 *
 * Each saved entry carries a pencil button, because the moment you notice a sandbox needs
 * correcting is the moment you are looking at it in this list.
 */
export async function pickTarget(
  session: Session & { kind: 'ready' },
): Promise<PickerResult | undefined> {
  const picker = vscode.window.createQuickPick<QuickPickSandboxItem>();
  picker.title = 'Switch SFCC sandbox';
  picker.placeholder = 'Choose a sandbox, or type an address or an on-demand id like abcd-001';
  picker.matchOnDescription = true;
  picker.matchOnDetail = true;
  picker.buttons = [PASSWORDS_BUTTON];

  /**
   * The list, with the instance you are on at the top.
   *
   * Every row carries actions that apply to that row — open Business Manager, the logs, a
   * storefront — and the sandbox you want those for is overwhelmingly the one you are already
   * pointed at. Leaving it in list order means scrolling past everything else to reach the
   * thing you are working in, and the longer the list the worse that gets.
   *
   * It also makes the safe default literal rather than arranged: the row Enter activates is
   * the first one, and the first one is where you already are.
   */
  const configured = (): QuickPickSandboxItem[] =>
    [
      ...session.sandboxes.filter((sandbox) => sandbox.hostname === session.hostname),
      ...session.sandboxes.filter((sandbox) => sandbox.hostname !== session.hostname),
    ].map((sandbox) => {
      const isActive = sandbox.hostname === session.hostname;
      const badges = [
        sandbox.protected ? '$(shield) protected' : undefined,
        sandbox.source === 'user' ? 'personal' : undefined,
      ].filter((badge): badge is string => badge !== undefined);

      return {
        label: `${isActive ? '$(check) ' : ''}${sandbox.label ?? sandbox.id}`,
        // The code version rather than a shortened hostname: the full address is on the next
        // line, and the version is the other field that decides where your code lands.
        description: sandbox.codeVersion,
        detail: [sandbox.hostname, ...badges]
          .filter((part) => part !== undefined && part !== '')
          .join(' · '),
        target: { kind: 'sandbox', sandbox },
        sandbox,
        buttons: [EDIT_BUTTON, ACTIONS_BUTTON],
      };
    });

  const addItem: QuickPickSandboxItem = {
    label: '$(add) Add a sandbox…',
    detail: 'Save a new sandbox to your list',
    action: 'add',
  };

  const saveActiveItem: QuickPickSandboxItem = {
    label: `$(save) Save ${shortenHostname(session.hostname ?? '')} to your list`,
    detail: 'The sandbox dw.json points at right now — it is not saved yet',
    alwaysShow: true,
    action: 'save-active',
  };

  const storefrontsItem: QuickPickSandboxItem = {
    label: '$(browser) Sites…',
    detail:
      session.sites.length === 0
        ? 'The sites every sandbox can open — none yet'
        : `The sites every sandbox can open · ${session.sites.length} configured`,
    action: 'storefronts',
  };

  /** Rebuild the item list, offering whatever the user has typed as an ad-hoc target. */
  const refresh = (value: string): void => {
    const items = configured();
    const typed = value.trim();
    let adHocOffered = false;

    if (typed !== '') {
      let hostname: string | undefined;
      try {
        hostname = normalizeHostname(typed);
      } catch {
        hostname = undefined;
      }

      // Only offer it when it is not already an entry, so the list stays free of duplicates.
      if (hostname !== undefined && !session.sandboxes.some((s) => s.hostname === hostname)) {
        items.unshift({
          label: `$(arrow-right) Switch to ${shortenHostname(hostname)}`,
          detail: `${hostname} · not saved to your list`,
          alwaysShow: true,
          target: { kind: 'ad-hoc', hostname },
        });
        adHocOffered = true;
      }
    }

    // Offered first, because on a first run it is the only row that does anything, and it is
    // the answer to a question the developer has not been asked yet.
    if (session.hostname !== undefined && session.active === undefined) {
      items.unshift(saveActiveItem);
    }
    items.push(addItem, storefrontsItem);
    picker.items = items;

    // Which row is highlighted is which row Enter activates, so it is a safety decision
    // rather than a cosmetic one.
    if (adHocOffered) {
      // They typed an address; that is what they are aiming at.
      picker.activeItems = [items[0] as QuickPickSandboxItem];
    } else if (typed === '') {
      // Nothing typed: focus the sandbox already in use, so opening the picker to check
      // where you are and pressing Enter changes nothing. Highlighting whatever happens to
      // be first instead would turn a glance at the list into a silent sandbox change — the
      // exact failure this product exists to prevent. It is first anyway now, but this is
      // stated rather than inherited: the guarantee should not rest on the ordering above.
      //
      // When the active host is in no entry, the safe row is the one that saves it rather
      // than whichever sandbox happens to sort first — leaving focus to chance is how a
      // glance at an unrecognised target becomes a switch to somewhere else.
      const current =
        items.find((item) => item.sandbox?.hostname === session.hostname) ??
        items.find((item) => item.action === 'save-active');
      picker.activeItems = current === undefined ? [] : [current];
    }
    // Otherwise they are filtering by name, and VS Code highlights the first match. Leave that
    // alone: clearing it here once made Enter close the list without switching.
  };

  refresh('');
  picker.onDidChangeValue(refresh);

  try {
    return await new Promise<PickerResult | undefined>((resolve) => {
      picker.onDidAccept(() => {
        const selected = picker.selectedItems[0];
        if (selected?.action === 'add') {
          resolve({ kind: 'add' });
        } else if (selected?.action === 'storefronts') {
          resolve({ kind: 'storefronts' });
        } else if (selected?.action === 'save-active') {
          resolve({ kind: 'save-active' });
        } else if (selected?.target !== undefined) {
          resolve({ kind: 'switch', target: selected.target });
        } else {
          resolve(undefined);
        }
        picker.hide();
      });

      picker.onDidTriggerItemButton((event) => {
        const sandbox = event.item.sandbox;
        if (sandbox === undefined) {
          return;
        }
        resolve(
          event.button === ACTIONS_BUTTON
            ? { kind: 'actions', sandbox }
            : { kind: 'edit', sandbox },
        );
        picker.hide();
      });

      picker.onDidTriggerButton(() => {
        resolve({ kind: 'passwords' });
        picker.hide();
      });

      picker.onDidHide(() => resolve(undefined));
      picker.show();
    });
  } finally {
    picker.dispose();
  }
}

/**
 * Confirm a switch to a protected instance (R12, A9).
 *
 * Modal on purpose. A toast can be missed, and the entire value of the flag is that it
 * cannot be walked past without noticing.
 */
async function confirmProtected(sandbox: Sandbox, forAi?: ForAi): Promise<boolean> {
  const enabled = vscode.workspace
    .getConfiguration('sfccSandboxSwitcher')
    .get<boolean>('confirmProtectedSwitch');
  if (enabled === false && forAi === undefined) {
    return true;
  }

  const question = vscode.window.showWarningMessage(
    `Switch to the protected sandbox "${sandbox.label ?? sandbox.id}"?`,
    {
      modal: true,
      detail:
        (forAi === undefined
          ? ''
          : 'An AI tool asked for this switch. It waits about two minutes, and after that ' +
            'Switch does nothing.\n\n') +
        `Uploads will go to ${sandbox.hostname}.\n\n` +
        'This instance is marked as protected, usually because it is shared with other ' +
        'people. Code you save will be uploaded there.',
    },
    'Switch',
  );
  return (await (forAi === undefined ? question : whileWanted(question, sandbox, forAi))) === 'Switch';
}

/**
 * The answer to a question asked for an AI tool, unless the tool stops waiting first.
 *
 * VS Code cannot take a question back, so it stays on screen. Nothing waits for it any more, or
 * it would hold up every later switch.
 */
async function whileWanted(
  question: Thenable<string | undefined>,
  sandbox: Sandbox,
  forAi: ForAi,
): Promise<string | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const abandoned = new Promise<'abandoned'>((resolve) => {
    timer = setInterval(() => {
      if (!forAi.stillWanted()) {
        resolve('abandoned');
      }
    }, 500);
  });
  try {
    const answer = await Promise.race([question, abandoned]);
    if (answer === 'abandoned') {
      void question.then((late) => {
        if (late === 'Switch') {
          sayTooLate(sandbox);
        }
      });
      throw new NotSwitched('No longer waiting.');
    }
    return answer;
  } finally {
    clearInterval(timer);
  }
}

function sayTooLate(sandbox: Sandbox): void {
  void vscode.window.showWarningMessage(
    `The AI tool stopped waiting, so nothing was switched. To switch to ${sandboxLabel(sandbox)} ` +
      'anyway, choose it in the status bar.',
  );
}

function needsPerson(name: string, what: string): NotSwitched {
  return new NotSwitched(
    `${name} ${what} saved, so nothing was switched. The person has to switch to it once from ` +
      'the status bar in VS Code. After that it works from here too.',
  );
}

/**
 * Resolve the username for a target, asking when it is not known (R7).
 *
 * The one of the sandbox being left is only suggested: it can be a different person's.
 */
async function resolveUsername(
  target: SwitchTarget,
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
  forAi: boolean,
): Promise<string | undefined> {
  if (target.kind === 'sandbox' && target.sandbox.username !== undefined) {
    return target.sandbox.username;
  }

  // The file may already say who signs in to this one.
  const hostname = target.kind === 'sandbox' ? target.sandbox.hostname : target.hostname;
  const written = readConfigEntries(session.dwJson).find(
    (entry) => entry.hostname === hostname && entry.username !== undefined,
  );
  const known =
    written?.username ??
    (hostname === session.hostname ? usualUsername(session) : undefined) ??
    rememberedUsername(hostname) ??
    (await usernameWithSignIn(hostname, session, secrets));
  if (known !== undefined) {
    return known;
  }

  if (forAi) {
    throw needsPerson(hostname, 'has no username');
  }
  return askForUsername(hostname, session);
}

/**
 * Find what to sign in with, asking if nothing is stored (R7).
 *
 * Deliberately does *not* save. A password typed for a switch that then fails — or for a
 * host typed by mistake and abandoned — would otherwise sit in the keychain forever, keyed
 * to an instance the developer never used. The caller stores it once the switch has actually
 * happened.
 *
 * @returns undefined if the user backed out.
 */
async function resolveSignIn(
  signIn: SignInTarget,
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
  forAi: boolean,
): Promise<NewSignIn | undefined> {
  const nothingToSave = async (): Promise<void> => undefined;
  const stored = await signInFor(secrets, signIn.account);
  if (stored !== undefined) {
    return { value: stored.value, save: nothingToSave };
  }

  // Already written in this very file for this account, so asking for it would be theatre.
  // Not copied to the keychain: that is what the import is for, and it asks first.
  const written = readConfigEntries(session.dwJson).find(
    (entry) =>
      entry.password !== undefined &&
      entry.username !== undefined &&
      credentialAccount(entry.username, entry.hostname) === signIn.account,
  );
  if (written?.password !== undefined) {
    return { value: written.password, save: nothingToSave };
  }

  if (forAi) {
    throw needsPerson(sandboxLabel(signIn.sandbox), 'has no password or key');
  }
  return askForSignIn(signIn, session, secrets);
}

/**
 * Offer to save the current sandbox when `dw.json` is the only place that knows part of it.
 *
 * A switch has to take out a name and a separate upload address, because both belong to the
 * sandbox being left. Most files have neither and are never asked about.
 *
 * @returns false when the user backed out, in which case nothing may be written.
 */
async function keepWhatWouldBeLost(
  hostname: string,
  session: Session & { kind: 'ready' },
  forAi: boolean,
): Promise<boolean> {
  const leaving = readTopLevelOnly(session.dwJson);
  if (
    leaving === undefined ||
    leaving.hostname === hostname ||
    isTemporary(session, 'hostname') ||
    (leaving.name === undefined && leaving.webdavHostname === undefined)
  ) {
    return true;
  }

  const saved = session.sandboxes.find((sandbox) => sandbox.hostname === leaving.hostname);
  if (saved !== undefined) {
    if (
      leaving.webdavHostname === undefined ||
      saved.webdavHostname !== undefined ||
      isTemporary(session, 'webdavHostname')
    ) {
      return true;
    }
    if (forAi) {
      throw needsPerson(sandboxLabel(saved), 'has details in dw.json that are not');
    }
    const name = saved.label ?? saved.id;
    const choice = await vscode.window.showWarningMessage(
      `Remember the upload address of "${name}"?`,
      {
        modal: true,
        detail:
          `dw.json has a separate upload address for it, ${leaving.webdavHostname}. Switching ` +
          'takes it out of the file. Save it and it comes back when you do.',
      },
      'Save and switch',
      'Switch without saving',
    );
    if (choice === 'Save and switch') {
      updateSandbox(listFileFor(saved, session), saved.id, {
        webdavHostname: leaving.webdavHostname,
      });
    }
    return choice !== undefined;
  }

  const name = leaving.name ?? shortenHostname(leaving.hostname);
  if (forAi) {
    throw needsPerson(name, 'is the current sandbox and is not');
  }
  const choice = await vscode.window.showWarningMessage(
    `Save "${name}" to your list before switching?`,
    {
      modal: true,
      detail: 'dw.json is the only place its details are kept, and switching replaces them.',
    },
    'Save it first',
    'Switch without saving',
  );
  return choice === 'Save it first' ? saveActiveSandbox(session, leaving) : choice !== undefined;
}

/** A sign-in found in `dw.json`, and how to keep it. */
interface WrittenSignIn extends NewSignIn {
  account: string;
}

/** A key is for one sandbox, so what the same person uses on another one is their password. */
async function isPasswordElsewhere(
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
  username: string,
  value: string,
): Promise<boolean> {
  for (const target of signInTargets(session)) {
    if (target.username === username && (await secrets.get(target.account)) === value) {
      return true;
    }
  }
  return false;
}

/**
 * What `dw.json` signs in with now, when that is saved nowhere else.
 *
 * The switch writes over it. One pasted in by hand, or there since before this extension was
 * installed, may be the only copy, and Business Manager never shows a key a second time. So it
 * is always saved, and all that is asked is whether it is a password or a key. An AI tool cannot
 * answer that, so for one it is filed as a password, which signs in just the same. When something
 * else is already saved for the same sandbox there is a real choice to make: a file can be the
 * newer of the two, or long out of date.
 *
 * @returns 'nothing' when there is nothing to keep, or undefined when the user backed out.
 */
async function signInToKeep(
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
  forAi: boolean,
): Promise<WrittenSignIn | 'nothing' | undefined> {
  const top = readTopLevel(session.dwJson);
  const value = top?.password;
  if (top === undefined || value === undefined || isTemporary(session, 'password')) {
    return 'nothing';
  }
  const saved = session.sandboxes.find((sandbox) => sandbox.hostname === top.hostname);
  const written = top.username ?? session.username ?? saved?.username;
  if (written === undefined) {
    return 'nothing';
  }
  // With only the username changed for now, the password still belongs to who signed in before.
  const usual = isTemporary(session, 'username') ? usualUsername(session) : undefined;
  const before =
    usual === undefined
      ? undefined
      : await signInFor(secrets, credentialAccount(usual, top.hostname));
  const username =
    usual !== undefined && (before === undefined || before.value === value) ? usual : written;
  const account = credentialAccount(username, top.hostname);
  const stored = await signInFor(secrets, account);
  const name = saved === undefined ? shortenHostname(top.hostname) : sandboxLabel(saved);
  if (stored === undefined) {
    if (forAi || (await isPasswordElsewhere(session, secrets, username, value))) {
      return { account, value, save: () => secrets.set(account, value) };
    }
    const save = await askPasswordOrKey(
      `dw.json signs in to ${name} with something not saved yet. What is it?`,
      secrets,
      { account, username, value },
    );
    return save === undefined ? undefined : { account, value, save };
  }
  if (stored.value === value || (await secrets.get(account)) === value) {
    return 'nothing';
  }

  if (forAi) {
    throw new NotSwitched(
      `dw.json signs in to ${name} with something other than what is saved for it, so nothing was ` +
        'switched. The person has to switch once from the status bar in VS Code and choose ' +
        'which to keep.',
    );
  }
  const choice = await vscode.window.showWarningMessage(
    `Which password or key for "${name}" is the right one?`,
    {
      modal: true,
      detail:
        'The one in dw.json is different from the one saved in your keychain. Switching takes it ' +
        'out of the file, so only the one you choose is kept.',
    },
    'The one in dw.json',
    'The saved one',
  );
  if (choice === undefined) {
    return undefined;
  }
  return choice === 'The saved one'
    ? 'nothing'
    : {
        account,
        value,
        save: () =>
          stored.kind === 'key'
            ? saveKey(secrets, account, { value, savedAt: new Date() })
            : secrets.set(account, value),
      };
}

/** What a completed switch tells the caller. */
export interface SwitchOutcome {
  /** Short description of the new target, for the confirmation message. */
  description: string;
}

/**
 * Perform a switch.
 *
 * @param confirmed the user is already on this sandbox, so a protected one is not asked about.
 * @returns the outcome on success, or undefined when the user backed out at any prompt.
 */
export async function switchTo(
  target: SwitchTarget,
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
  uploads: ProphetUploads,
  forAi?: ForAi,
  confirmed = false,
): Promise<SwitchOutcome | undefined> {
  const isForAi = forAi !== undefined;
  const hostname = target.kind === 'sandbox' ? target.sandbox.hostname : target.hostname;
  const sandbox: Sandbox =
    target.kind === 'sandbox'
      ? target.sandbox
      : { id: shortenHostname(hostname), hostname, protected: false, source: 'project' };

  // Without one of its own it would run on the version of the sandbox being left. A file with
  // no version at all has nothing to pass on, and Salesforce's tools work without one.
  const needsCodeVersion =
    hostname !== session.hostname &&
    session.codeVersion !== undefined && chosenCodeVersion(sandbox, session) === undefined;
  if (needsCodeVersion && isForAi) {
    throw needsPerson(sandboxLabel(sandbox), 'has no code version');
  }

  if (target.kind === 'sandbox' && target.sandbox.protected && !confirmed) {
    if (!(await confirmProtected(target.sandbox, forAi))) {
      return undefined;
    }
  }

  const username = await resolveUsername(target, session, secrets, isForAi);
  if (username === undefined || username === '') {
    return undefined;
  }

  const keep = await signInToKeep(session, secrets, isForAi);
  if (keep === undefined) {
    return undefined;
  }
  const account = credentialAccount(username, hostname);
  const resolved =
    keep !== 'nothing' && keep.account === account
      ? keep
      : await resolveSignIn({ sandbox, username, account }, session, secrets, isForAi);
  if (resolved === undefined) {
    return undefined;
  }

  if (!(await keepWhatWouldBeLost(hostname, session, isForAi))) {
    return undefined;
  }

  const isSaved = target.kind === 'sandbox';
  const entered = needsCodeVersion
    ? await askForCodeVersion(sandbox, isSaved, session)
    : undefined;
  if (needsCodeVersion && entered === undefined) {
    return undefined;
  }
  const codeVersion = entered ?? sandbox.codeVersion;
  // Said outright when there is none: an address changed by hand can have left the upload
  // address of the previous sandbox beside it.
  const webdavHostname =
    sandbox.webdavHostname ??
    (hostname === session.hostname
      ? undefined
      : (readConfigEntries(session.dwJson).find((entry) => entry.hostname === hostname)
          ?.webdavHostname ?? null));

  // Everything is resolved; now the single write. Worked out before uploads are stopped, so a
  // file that cannot be edited stops nothing, and re-choosing the current sandbox does not
  // interrupt uploads that are already going to the right place.
  const prepared = prepareSwitch(session.file, {
    hostname,
    username,
    password: resolved.value,
    ...(codeVersion === undefined ? {} : { codeVersion }),
    ...(webdavHostname === undefined ? {} : { webdavHostname }),
  });
  // The last moment before anything changes, whatever was waited for above.
  if (forAi?.stillWanted() === false) {
    sayTooLate(sandbox);
    throw new NotSwitched('No longer waiting.');
  }
  // Before the write that replaces it, so a keychain that refuses means nothing is lost.
  if (keep !== 'nothing') {
    await keep.save();
  }
  // An edited address is still the same sandbox, so nothing is being left.
  if (hostname !== session.hostname && session.active?.id !== sandbox.id) {
    keepCodeVersion(session);
  }
  if (prepared.changed) {
    await uploads.during(prepared.write, readSession);
  }

  // Both of them: the file is about to be the only place that knew the one being left.
  const leaving = usualUsername(session);
  if (
    session.hostname !== undefined &&
    session.hostname !== hostname &&
    leaving !== undefined &&
    session.active?.username === undefined &&
    !isTemporary(session, 'hostname')
  ) {
    rememberUsername(session.hostname, leaving);
  }
  if (sandbox.username === undefined) {
    rememberUsername(hostname, username);
  }
  forgetTemporary(session);

  // Only now, with the switch actually done, is the credential worth keeping. Storing it
  // earlier would leave an entry for an instance the developer never ended up using.
  await resolved.save();
  if (entered !== undefined && isSaved) {
    saveCodeVersion(sandbox, entered, session);
  }

  return { description: shortenHostname(hostname) };
}

/**
 * Bring `dw.json` in line with an edit to the sandbox in use.
 *
 * Without this the list says one thing and uploads do another until the next switch. Only the
 * field that was edited is written: a code version set by hand in the file is not undone by
 * renaming the sandbox. Clearing a code version or username leaves the file alone, because
 * that means "this list has no opinion".
 *
 * @param edited the sandbox as it was before the edit.
 * @param session the workspace as it was before the edit.
 * @returns 'not-needed' when the edit does not concern the file, or 'declined' when the user
 *   backed out of a question and the file still has the old details.
 */
export async function applyEdit(
  edited: Sandbox,
  changes: SandboxChanges,
  session: Session & { kind: 'ready' },
  secrets: SecretStorageCredentialStore,
  uploads: ProphetUploads,
): Promise<'applied' | 'not-needed' | 'declined'> {
  if (session.active?.id !== edited.id || session.active.source !== edited.source) {
    return 'not-needed';
  }
  const fresh = readSession();
  const listed =
    fresh.kind === 'ready'
      ? fresh.sandboxes.find((s) => s.id === edited.id && s.source === edited.source)
      : undefined;
  if (listed === undefined) {
    return 'not-needed';
  }
  // One for a team's list is remembered on this computer instead of being written there.
  const updated: Sandbox =
    typeof changes.username === 'string' && listed.username === undefined
      ? { ...listed, username: changes.username.trim() }
      : listed;

  const top = readTopLevel(session.dwJson);
  const username = top?.username ?? session.username;
  const movesSignIn =
    updated.hostname !== edited.hostname ||
    (typeof changes.username === 'string' && updated.username !== username);
  const details: Partial<SwitchPatch> = {
    ...(typeof changes.codeVersion === 'string' && updated.codeVersion !== undefined
      ? { codeVersion: updated.codeVersion }
      : {}),
    ...(changes.webdavHostname === undefined
      ? {}
      : { webdavHostname: updated.webdavHostname ?? null }),
  };
  if (!movesSignIn && Object.keys(details).length === 0) {
    return 'not-needed';
  }

  // A corrected address is still the same sandbox, so the same person signs in to it.
  if (
    updated.hostname !== edited.hostname &&
    updated.username === undefined &&
    username !== undefined
  ) {
    rememberUsername(updated.hostname, username);
  }

  // A different address or username needs a different password, so it is a switch in all but
  // name. So is a file that has no sign-in yet.
  if (movesSignIn || username === undefined || top?.password === undefined) {
    const outcome = await switchTo(
      { kind: 'sandbox', sandbox: updated },
      session,
      secrets,
      uploads,
      undefined,
      updated.hostname === session.hostname,
    );
    return outcome === undefined ? 'declined' : 'applied';
  }

  const prepared = prepareSwitch(session.file, {
    hostname: updated.hostname,
    username,
    password: top.password,
    ...details,
  });
  if (!prepared.changed) {
    return 'not-needed';
  }
  await uploads.during(prepared.write, readSession);
  return 'applied';
}
