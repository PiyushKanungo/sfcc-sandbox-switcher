/**
 * Offering to save what somebody changed in `dw.json` by hand.
 *
 * The list is what comes back on the next switch, so a change made only in the file is gone by
 * then. Saving it is offered. "Use temporarily" is an answer too: it stays in the file until the
 * next switch and is not asked about again.
 *
 * An address that is in the list already is a different question. The rest of the file still
 * belongs to the previous sandbox, so switching there properly is what is offered.
 */

import {
  credentialAccount,
  preparePasswordUpdate,
  readConfigEntries,
  readTopLevel,
  sandboxLabel,
  shortenHostname,
  updateSandbox,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { saveActiveSandbox } from './add-sandbox';
import { chosenCodeVersion, keepCodeVersion, sharedNote } from './code-version';
import { isShared, listFileFor } from './list-files';
import type { ProphetUploads } from './prophet';
import type { SecretStorageCredentialStore } from './secret-storage';
import { type Session, readSession } from './session';
import { askPasswordOrKey } from './sign-in-actions';
import { type Ready, signInFor } from './sign-ins';
import { switchTo } from './switch';
import { type Detail, isTemporary, markTemporary, unmarkTemporary } from './temporary';
import { rememberUsername, rememberedUsername } from './usernames';

type Details = Partial<Record<Detail, string>>;

/** Something that was only in the file, and where it belongs. */
interface FoundSignIn {
  account: string;
  username: string;
  value: string;
}

const NAMES: Record<Detail, string> = {
  hostname: 'address',
  codeVersion: 'code version',
  username: 'username',
  webdavHostname: 'upload address',
  // Which of the two it is can only be asked.
  password: 'password or key',
};

/** An unanswered message goes to the bell after a while, so a later change needs a new one. */
const STILL_ON_SCREEN_MS = 30_000;

/** Whether a username is remembered here, rather than given to the whole team. */
function staysHere(session: Ready): boolean {
  const { active } = session;
  return (
    active !== undefined &&
    active.username === undefined &&
    isShared(listFileFor(active, session), session)
  );
}

/** What the file says now. */
function detailsOf(session: Ready): Details {
  const written =
    readTopLevel(session.dwJson) ??
    readConfigEntries(session.dwJson).find((entry) => entry.hostname === session.hostname);
  const all: Record<Detail, string | undefined> = {
    hostname: session.hostname,
    codeVersion: session.codeVersion,
    username: session.username,
    webdavHostname: written?.webdavHostname,
    password: written?.password,
  };
  const known: Details = {};
  for (const detail of Object.keys(all) as Detail[]) {
    const value = all[detail];
    if (value !== undefined) {
      known[detail] = value;
    }
  }
  return known;
}

/** "a", "a and b", "a, b and c". */
function listed(details: Detail[]): string {
  const names = details.map((detail) => NAMES[detail]);
  return names.length === 1
    ? (names[0] as string)
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] ?? ''}`;
}

export class HandEdits {
  private readonly seen = new Map<string, Ready>();
  /** The question on screen, so saving a file while typing does not ask at every pause. */
  private asking: { about: string; since: number } | undefined;

  constructor(
    private readonly secrets: SecretStorageCredentialStore,
    private readonly uploads: () => ProphetUploads,
    private readonly refresh: () => void,
  ) {}

  /** This extension wrote the file itself, so what is in it now was not changed by hand. */
  accept(session: Session): void {
    if (session.kind === 'ready') {
      this.seen.set(session.file, session);
    }
  }

  /** Called after every refresh. */
  async notice(session: Session): Promise<void> {
    if (session.kind !== 'ready') {
      return;
    }
    const now = detailsOf(session);
    const previous = this.seen.get(session.file);
    this.seen.set(session.file, session);
    if (previous === undefined || now.hostname === undefined) {
      return;
    }
    const before = detailsOf(previous);

    const changed = (Object.keys(now) as Detail[]).filter(
      (detail) => now[detail] !== before[detail],
    );
    if (changed.length === 0) {
      return;
    }
    // Asked about afresh, whatever was said about the value before it.
    unmarkTemporary(session, changed);

    // With a password of its own typed in as well, it is a setup to save, not one to replace.
    const elsewhere =
      session.active !== undefined &&
      changed.includes('hostname') &&
      !changed.includes('password');
    const unsaved = await this.unsaved(
      elsewhere ? (Object.keys(now) as Detail[]) : changed,
      now,
      session,
    );
    if (unsaved.length === 0) {
      return;
    }
    const about = JSON.stringify([session.file, now.hostname, [...unsaved].sort()]);
    const since = Date.now();
    if (this.asking?.about === about && since - this.asking.since < STILL_ON_SCREEN_MS) {
      return;
    }
    const question = { about, since };
    this.asking = question;
    try {
      await (elsewhere
        ? this.offerSwitch(unsaved, previous, session)
        : this.ask(unsaved, before, session));
    } catch (error) {
      void vscode.window.showErrorMessage(
        `Could not finish with the changes in dw.json: ${(error as Error).message}`,
      );
    } finally {
      if (this.asking === question) {
        this.asking = undefined;
      }
    }
  }

  /** The changes that saved details do not already agree with. */
  private async unsaved(changed: Detail[], now: Details, session: Ready): Promise<Detail[]> {
    const sandbox = session.active;
    if (sandbox === undefined) {
      // Not in any list. Its other details are saved along with it.
      return changed.includes('hostname') ? changed : [];
    }
    const remembered = rememberedUsername(sandbox.hostname);
    const saved: Details = {
      hostname: sandbox.hostname,
      // One that does not say who signs in takes whoever is in the file.
      ...(sandbox.username !== undefined
        ? { username: sandbox.username }
        : changed.includes('hostname') && now.username !== undefined
          ? { username: now.username }
          : remembered === undefined
            ? {}
            : { username: remembered }),
      ...(sandbox.webdavHostname === undefined ? {} : { webdavHostname: sandbox.webdavHostname }),
    };
    const version = chosenCodeVersion(sandbox, session);
    if (version !== undefined) {
      saved.codeVersion = version;
    }
    if (now.username !== undefined && changed.includes('password')) {
      const account = credentialAccount(now.username, sandbox.hostname);
      // Only the one in use: a sandbox with a key refuses the password, saved or not.
      const used = await signInFor(this.secrets, account);
      if (used !== undefined) {
        saved.password = used.value;
      }
    }
    return changed.filter((detail) => now[detail] !== saved[detail]);
  }

  private async ask(unsaved: Detail[], before: Details, session: Ready): Promise<void> {
    const { active } = session;
    const name =
      active === undefined ? shortenHostname(session.hostname as string) : sandboxLabel(active);
    if (unsaved.join() === 'password' && (await this.isPasswordBesideKey(session))) {
      await this.offerKey(name, before, session);
      return;
    }
    const inList = unsaved.filter(
      (detail) =>
        detail !== 'password' && !(detail === 'username' && staysHere(session)),
    );
    const choice = await vscode.window.showInformationMessage(
      active === undefined
        ? `dw.json was changed to ${name}, which is not in your list. Save it, or use it ` +
            'temporarily until you switch?'
        : `The ${listed(unsaved)} in dw.json changed. Save this for ${name}, or use it ` +
            'temporarily until you switch?' +
            (inList.length > 0 ? sharedNote(active, session) : ''),
      'Save',
      'Use temporarily',
    );
    if (choice === undefined) {
      return;
    }

    const now = this.stillOn(session, name);
    if (now === undefined) {
      return;
    }
    if (choice === 'Use temporarily') {
      markTemporary(now, unsaved, before.username);
      return;
    }
    if (await this.save(unsaved, name, now)) {
      unmarkTemporary(now, unsaved);
      vscode.window.setStatusBarMessage(`$(check) Saved for ${name}`, 4000);
    }
    this.refresh();
  }

  /** The saved password was typed in for a sandbox that signs in with a key. */
  private async isPasswordBesideKey(session: Ready): Promise<boolean> {
    const { hostname, username, password } = detailsOf(session);
    if (hostname === undefined || username === undefined || password === undefined) {
      return false;
    }
    const account = credentialAccount(username, hostname);
    const used = await signInFor(this.secrets, account);
    return (
      used?.kind === 'key' &&
      used.value !== password &&
      (await this.secrets.get(account)) === password
    );
  }

  /** There is nothing to save, but uploads are about to fail. */
  private async offerKey(name: string, before: Details, session: Ready): Promise<void> {
    const back = 'Put the key back';
    const choice = await vscode.window.showWarningMessage(
      `dw.json now has your password for ${name}, which uses a WebDAV key. A sandbox with a key ` +
        'does not accept the password for uploads.',
      back,
      'Use temporarily',
    );
    const now = choice === undefined ? undefined : this.stillOn(session, name);
    if (now === undefined) {
      return;
    }
    if (choice !== back) {
      markTemporary(now, ['password'], before.username);
      return;
    }
    const { hostname, username } = detailsOf(now);
    const key =
      hostname === undefined || username === undefined
        ? undefined
        : await signInFor(this.secrets, credentialAccount(username, hostname));
    if (hostname === undefined || username === undefined || key === undefined) {
      return;
    }
    const prepared = preparePasswordUpdate(now.file, { hostname, username }, key.value);
    if (prepared.changed) {
      await this.uploads().during(prepared.write, readSession);
      vscode.window.setStatusBarMessage(`$(check) dw.json has the key for ${name} again`, 4000);
    }
    this.refresh();
  }

  /** A message can sit there while the file moves on, so everything is read again. */
  private stillOn(session: Ready, name: string): Ready | undefined {
    const now = readSession();
    if (
      now.kind === 'ready' &&
      now.file === session.file &&
      now.hostname === session.hostname &&
      now.active?.id === session.active?.id
    ) {
      return now;
    }
    void vscode.window.showWarningMessage(
      `Nothing was changed, because dw.json is not on ${name} any more.`,
    );
    return undefined;
  }

  /**
   * The address of a saved sandbox was typed in: offer to switch to it properly.
   *
   * @param previous the workspace before that, which is what a switch would be leaving.
   */
  private async offerSwitch(unsaved: Detail[], previous: Ready, session: Ready): Promise<void> {
    const sandbox = session.active;
    if (sandbox === undefined) {
      return;
    }
    // Until they switch, the file mixes two sandboxes. What it signs in with belongs to the
    // previous one, and must neither be lost nor be saved for this one.
    const kept = await this.keepPrevious(previous);
    markTemporary(session, unsaved, previous.username);

    const name = sandboxLabel(sandbox);
    const choice = await vscode.window.showInformationMessage(
      `The address in dw.json is your saved sandbox ${name}, but the other details are not the ` +
        `saved ones. Switch to ${name} with its saved details, or use dw.json as it is until ` +
        'you switch?',
      `Switch to ${name}`,
      'Use temporarily',
    );
    if (choice !== undefined && kept !== undefined) {
      await this.fileProperly(kept, previous);
    }
    if (choice === undefined || choice === 'Use temporarily') {
      return;
    }
    const now = this.stillOn(session, name);
    if (now?.active === undefined) {
      return;
    }
    const outcome = await switchTo(
      { kind: 'sandbox', sandbox: now.active },
      { ...previous, sandboxes: now.sandboxes },
      this.secrets,
      this.uploads(),
    );
    if (outcome !== undefined) {
      vscode.window.setStatusBarMessage(`$(check) Switched to ${name}`, 4000);
    }
    this.refresh();
  }

  /**
   * Keep what only the file knew about the previous sandbox, as a switch would have.
   *
   * @returns what was saved as a password without knowing whether it is one.
   */
  private async keepPrevious(previous: Ready): Promise<FoundSignIn | undefined> {
    const { hostname, username, password } = detailsOf(previous);
    let kept: FoundSignIn | undefined;
    if (
      hostname !== undefined &&
      username !== undefined &&
      password !== undefined &&
      !isTemporary(previous, 'password')
    ) {
      const account = credentialAccount(username, hostname);
      if ((await signInFor(this.secrets, account)) === undefined) {
        await this.secrets.set(account, password);
        kept = { account, username, value: password };
      }
    }
    keepCodeVersion(previous);
    return kept;
  }

  /** Ask what was saved, now that the person is here. Without an answer it stays a password. */
  private async fileProperly(kept: FoundSignIn, previous: Ready): Promise<void> {
    const name =
      previous.active === undefined
        ? shortenHostname(previous.hostname as string)
        : sandboxLabel(previous.active);
    const save = await askPasswordOrKey(
      `dw.json signed in to ${name} with something not saved yet. What was it?`,
      this.secrets,
      kept,
    );
    if (save === undefined) {
      return;
    }
    await save();
    if ((await signInFor(this.secrets, kept.account))?.kind === 'key') {
      await this.secrets.delete(kept.account);
    }
  }

  /** @returns false when the person backed out, in which case nothing has been saved. */
  private async save(unsaved: Detail[], name: string, session: Ready): Promise<boolean> {
    const now = detailsOf(session);
    const saveSignIn = unsaved.includes('password')
      ? await this.askWhatItIs(name, now, session)
      : async (): Promise<void> => undefined;
    if (saveSignIn === undefined) {
      return false;
    }

    const sandbox = session.active;
    if (sandbox === undefined) {
      if (!(await saveActiveSandbox(session))) {
        return false;
      }
    } else {
      const onlyHere = staysHere(session);
      const changes = Object.fromEntries(
        (['codeVersion', 'username', 'webdavHostname'] as const)
          .filter((detail) => unsaved.includes(detail) && now[detail] !== undefined)
          .filter((detail) => detail !== 'username' || !onlyHere)
          .map((detail) => [detail, now[detail]]),
      );
      if (
        Object.keys(changes).length > 0 &&
        !updateSandbox(listFileFor(sandbox, session), sandbox.id, changes)
      ) {
        throw new Error(`"${sandbox.id}" is not in its list file any more.`);
      }
      if (onlyHere && unsaved.includes('username') && now.username !== undefined) {
        rememberUsername(sandbox.hostname, now.username);
      }
    }
    await saveSignIn();
    return true;
  }

  private async askWhatItIs(
    name: string,
    now: Details,
    session: Ready,
  ): Promise<(() => Promise<void>) | undefined> {
    const { username, password: value } = now;
    if (username === undefined || value === undefined) {
      throw new Error('dw.json has no username to save the password for.');
    }
    const account = credentialAccount(username, session.hostname as string);
    const hasKey = (await signInFor(this.secrets, account))?.kind === 'key';
    return askPasswordOrKey(
      `What did you put in dw.json for ${name}?`,
      this.secrets,
      { account, username, value },
      hasKey,
    );
  }
}
