/**
 * Keeping Prophet's uploads off the previous sandbox.
 *
 * Prophet takes the address and password from `dw.json` when its uploads *start*, and keeps
 * using them until they are started again. It notices the file change and updates everything
 * else, so nothing looks wrong: the status bar names the new sandbox while every save still
 * goes to the old one. Watched happening with Prophet 1.4.81.
 *
 * So a switch stops the uploads first, and offers to start them again on the new sandbox.
 * Offered rather than done, because starting replaces every cartridge there.
 *
 * Everything here goes through commands and tools Prophet publishes. When one is missing, the
 * wording says what is not known rather than guessing.
 */

import {
  readDwJson,
  readTargets,
  readTopLevel,
  sandboxLabel,
  shortenHostname,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { CARTRIDGE_FILES, EarlySaves, isUploaded } from './early-saves';
import type { Session } from './session';

const PROPHET_ID = 'SqrTT.prophet';
const START = 'extension.prophet.command.enable.upload';
const STOP = 'extension.prophet.command.disable.upload';
const STATUS_TOOL = 'sfcc_upload_status';

/** How long to wait for Prophet, in milliseconds. */
export interface Waits {
  /**
   * After any change to the file. Prophet waits a second and then searches the project, and
   * until that is done it starts with the old details. On real projects that took up to 8
   * seconds. The address is checked afterwards, but by then it has contacted the old sandbox,
   * and it says nothing about a password.
   */
  change: number;
  /** Before another start, when it had not read the file yet. */
  retry: number;
  /** For one answer. On a busy computer it can take longer, and then it is asked again. */
  reply: number;
  /** For it to say which address it started with. After that it is stopped. */
  confirm: number;
  /** For Prophet to start by itself after a window opens. It searches the project first. */
  begin: number;
  /** Between two looks at how far the first upload is. */
  poll: number;
  /** After a sign that uploads may have started, for more of them to arrive. */
  gather: number;
  /** Between two looks for uploads started by hand, when the last one found nothing. */
  quiet: number;
  /** For the first upload. Long, because it can also be waiting for an answer from the person. */
  finish: number;
}

const WAITS: Waits = {
  change: 12_000,
  retry: 2500,
  reply: 3000,
  confirm: 10_000,
  begin: 2 * 60_000,
  poll: 2000,
  gather: 500,
  quiet: 30_000,
  finish: 30 * 60_000,
};
const ATTEMPTS = 6;

type Ready = Session & { kind: 'ready' };

/** What stopping achieved. `unknown` when Prophet cannot say whether it was uploading. */
type Stopped = 'stopped' | 'idle' | 'unknown' | 'failed';

/** The part of a target Prophet captures when uploads start. */
function signature(session: Ready): string {
  return JSON.stringify([
    session.hostname,
    session.codeVersion,
    session.username,
    readTopLevel(session.dwJson)?.password,
  ]);
}

function nameOf(session: Ready): string {
  return session.active === undefined
    ? shortenHostname(session.hostname ?? '')
    : sandboxLabel(session.active);
}

/** The name of whichever sandbox has an address, which need not be the one in use. */
function nameFor(hostname: string, session: Ready): string {
  const sandbox = session.sandboxes.find((candidate) => candidate.hostname === hostname);
  return sandbox === undefined ? shortenHostname(hostname) : sandboxLabel(sandbox);
}

const isActive = (): boolean => vscode.extensions.getExtension(PROPHET_ID)?.isActive === true;

/** Whether Prophet is set to upload without being asked. */
const startsByItself = (): boolean =>
  vscode.extensions.getExtension(PROPHET_ID) !== undefined &&
  vscode.workspace.getConfiguration('extension.prophet').get<boolean>('upload.enabled') === true;

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** What Prophet said since uploads last started. */
function sinceStart(log: string): string {
  return log.slice(Math.max(0, log.lastIndexOf("dw.json hostname: '")));
}

/** The address uploads last started with. */
function addressIn(log: string): string | undefined {
  const addresses = [...log.matchAll(/dw\.json hostname: '([^']*)'/g)];
  return addresses[addresses.length - 1]?.[1]?.trim().toLowerCase();
}

/**
 * The address of a start that is running now. Undefined while Prophet has not said, so an
 * address from before uploads were stopped is not mistaken for the answer.
 */
function runningAddress(log: string): string | undefined {
  const lines = log.split(/\r?\n/);
  const stopped = lines.lastIndexOf('Stopping');
  const began = Math.max(lines.lastIndexOf('Starting...'), lines.lastIndexOf('Restarting'));
  return addressIn(lines.slice(Math.max(stopped, began) + 1).join('\n'));
}

/** The code version uploads go to. Prophet says so once it has connected. */
function versionIn(log: string): string | undefined {
  const version =
    /while uploading is processed into "([^"]*)"/.exec(log)?.[1] ??
    // Without that warning, it is the one that is active on the sandbox.
    /Current active version is: '([^']*)'/.exec(log)?.[1];
  return version === 'undefined' ? undefined : version;
}

/** Whether saves are uploaded. Its log is short, so the line can be gone after a few of them. */
function isWatching(log: string): boolean {
  return /^Watching files$/m.test(log) || /^\[[UCD] \d/m.test(log);
}

function hasStopped(said: string): boolean {
  return /^(Stopping|Restarting|Shutting down\.\.\.)$/m.test(said);
}

/** Why Prophet could not connect the last time it tried. */
type Refusal = 'sign-in' | 'code version' | 'connection';

function refusal(log: string): Refusal | undefined {
  const at = log.lastIndexOf('Unable validate connection!');
  if (at === -1 || log.lastIndexOf('Connection validated successfully') > at) {
    return undefined;
  }
  const reason = log.slice(at);
  if (reason.includes('Please check your credentials')) {
    return 'sign-in';
  }
  return reason.includes('Please check existence of code version') ? 'code version' : 'connection';
}

/** What to tell somebody whose uploads have ended. Prophet has the details. */
function whyNot(name: string, refused: Refusal | undefined, began: boolean): string {
  // Without a refusal it did connect, and failed after that.
  if (began || refused === undefined) {
    return (
      `Prophet stopped before it had uploaded everything to ${name}, so some files there may be ` +
      'old or missing. The reason is in its output, under "Prophet Uploader".'
    );
  }
  switch (refused) {
    case 'sign-in':
      return (
        `${name} did not accept the username and password or key in dw.json, so nothing is being ` +
        'uploaded.'
      );
    case 'code version':
      return (
        `Prophet could not find the code version on ${name}, so nothing is being uploaded. Check ` +
        'the code version in dw.json, or create it in Business Manager.'
      );
    default:
      return (
        `Prophet could not connect to ${name}, so nothing is being uploaded. Check its address ` +
        'and your network or VPN.'
      );
  }
}

/** Prophet tries a few times and says so. An error that is not followed by that is the end. */
function hasGivenUp(log: string): boolean {
  return log.lastIndexOf('\nError: ') > log.lastIndexOf('\nTrying to re-upload');
}

export class ProphetUploads implements vscode.Disposable {
  /** Each file when last seen, to recognise a change made elsewhere. */
  private readonly seen = new Map<string, Ready>();
  /** Counts starts, so one that is still waiting gives way to a newer one. */
  private starts = 0;
  /** Uploads we stopped that have not been started since. */
  private waiting = false;
  /** When a file last changed. Prophet may still hold what it said before. */
  private changedAt = 0;
  /** Whether Prophet has ever answered, so a failure now is not taken for an old version. */
  private reports = false;
  /** Starts from here that are not finished, which look after themselves. */
  private starting = 0;
  private watching = false;
  /** Cartridge files changed since Prophet was last asked, and when the first one was. */
  private changed = new Set<string>();
  private changedFrom: number | undefined;
  private nextLook: { at: number; timer: NodeJS.Timeout } | undefined;
  private lookedAt = 0;
  /** What Prophet had said when a failure was reported, so it is reported once. */
  private failure: string | undefined;
  private readonly listeners: vscode.Disposable[] = [];
  private closed = false;

  /** Whether uploads were stopped by a change and not started since. */
  get stopped(): boolean {
    return this.waiting;
  }

  /**
   * @param waits shortened by tests, which have no Prophet to wait for.
   * @param written told about every write made here, which is what sets it apart from a hand edit.
   */
  constructor(
    private readonly waits: Waits = WAITS,
    private readonly written?: (session: Session) => void,
  ) {}

  /**
   * Write `dw.json` with uploads stopped, then offer to start them on the new target.
   *
   * @param read re-reads the workspace, so the offer describes what is really in the file.
   */
  async during(write: () => void, read: () => Session): Promise<void> {
    const outcome = await this.stop();
    const before = read();
    if (before.kind === 'ready') {
      this.see(before);
    }
    try {
      write();
    } finally {
      this.changedAt = Date.now();
      // Also after a failed write: uploads are stopped either way, and saying nothing would
      // leave the developer believing they still run.
      const session = read();
      this.written?.(session);
      if (session.kind === 'ready') {
        this.see(session);
        this.announce(outcome, session);
      }
    }
  }

  /**
   * React to `dw.json` having been changed by something other than this extension.
   *
   * A hand edit or a `git checkout` leaves Prophet uploading to the previous sandbox in
   * exactly the same way a switch would.
   */
  async notice(session: Session): Promise<void> {
    if (session.kind !== 'ready') {
      return;
    }
    const previous = this.see(session);
    if (previous === undefined || signature(previous) === signature(session)) {
      return;
    }
    this.announce(await this.stop(), session);
  }

  /** Remember what a file says, and when it stopped saying something else. */
  private see(session: Ready): Ready | undefined {
    const previous = this.seen.get(session.file);
    this.seen.set(session.file, session);
    if (
      previous !== undefined &&
      JSON.stringify(previous.dwJson) !== JSON.stringify(session.dwJson)
    ) {
      this.changedAt = Date.now();
    }
    return previous;
  }

  private async stop(): Promise<Stopped> {
    if (!isActive()) {
      return 'idle';
    }

    const before = await this.log();
    try {
      await vscode.commands.executeCommand(STOP);
    } catch {
      return 'failed';
    }
    const after = await this.log();

    if (!before || !after) {
      const enabled = vscode.workspace
        .getConfiguration('extension.prophet')
        .get<boolean>('upload.enabled');
      return enabled === true ? 'stopped' : 'unknown';
    }
    // Prophet only writes "Stopping" when there was something to stop.
    return after !== before && /Stopping\s*$/.test(after) ? 'stopped' : 'idle';
  }

  /**
   * Prophet's recent upload messages, or undefined when this version cannot report them.
   *
   * Empty when it did not answer in time. That is not the same: it may be uploading anywhere.
   */
  private async log(): Promise<string | undefined> {
    // Absent in editors older than the language model API.
    const lm = (vscode as { lm?: typeof vscode.lm }).lm;
    if (lm?.invokeTool === undefined) {
      return undefined;
    }

    let timer: NodeJS.Timeout | undefined;
    try {
      const result = await Promise.race([
        lm.invokeTool(STATUS_TOOL, { input: {}, toolInvocationToken: undefined }),
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), this.waits.reply);
        }),
      ]);
      if (result === undefined) {
        return '';
      }
      this.reports = true;
      return result.content
        .map((part) => (part as { value?: unknown }).value)
        .filter((value): value is string => typeof value === 'string')
        .join('\n');
    } catch {
      return this.reports ? '' : undefined;
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  private announce(outcome: Stopped, session: Ready): void {
    if (outcome === 'failed') {
      void vscode.window.showWarningMessage(
        `Prophet may still be uploading to the previous sandbox. Run "Prophet: Clean ` +
          `Project/Upload all" to move it to ${nameOf(session)}.`,
      );
      return;
    }
    if (outcome === 'idle' && !this.waiting) {
      return;
    }
    if (session.hostname === undefined) {
      return;
    }
    this.waiting = outcome !== 'unknown';

    const start = `Start uploading to ${nameOf(session)}`;
    this.startWhen(
      vscode.window.showInformationMessage(
        outcome === 'unknown'
          ? 'If Prophet was uploading, it is stopped now, because it keeps using the old details ' +
              'until it is started again. Starting it uploads all your cartridges.'
          : 'Prophet uploads are stopped, because Prophet keeps using the old details until they ' +
              'are started again. Starting them uploads all your cartridges.',
        start,
      ),
      start,
      session,
    );
  }

  private startWhen(asked: Thenable<string | undefined>, button: string, session: Ready): void {
    void asked
      .then((choice) => (choice === button ? this.start(session) : undefined))
      .then(undefined, (error: unknown) => {
        void vscode.window.showErrorMessage(
          `Could not start Prophet uploads: ${(error as Error).message}`,
        );
      });
  }

  /** Start uploads, and make sure they really started on the sandbox that was promised. */
  private async start(offered: Ready): Promise<void> {
    const hostname = offered.hostname as string;
    const name = nameOf(offered);

    if (offered.active?.protected === true) {
      const choice = await vscode.window.showWarningMessage(
        `Upload all your cartridges to the protected sandbox "${name}"?`,
        {
          modal: true,
          detail: `This replaces the cartridges on ${hostname}, which other people may be using.`,
        },
        'Upload',
      );
      if (choice !== 'Upload') {
        return;
      }
    }

    this.starts += 1;
    this.starting += 1;
    const turn = this.starts;
    const progress = vscode.window.setStatusBarMessage(
      `$(sync~spin) Starting uploads to ${name} once Prophet has read dw.json…`,
    );
    try {
      for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
        if (attempt > 0) {
          await pause(this.waits.retry);
        }
        await this.settle();
        if (turn !== this.starts) {
          return;
        }

        // A message can sit on screen through several switches. Its button names a sandbox,
        // so it must never upload to a different one.
        const target = readTargets(readDwJson(offered.file).parsed);
        if (target.hostname !== hostname) {
          void vscode.window.showWarningMessage(
            `dw.json no longer points at ${name}, so Prophet uploads were not started.`,
          );
          return;
        }

        await vscode.commands.executeCommand(START);
        const confirmed = await this.confirm(hostname);
        if (turn !== this.starts) {
          return;
        }
        if (confirmed) {
          this.waiting = false;
          progress.dispose();
          await this.follow(
            name,
            new EarlySaves(),
            target.codeVersion === undefined ? offered : { ...offered, codeVersion: target.codeVersion },
            turn,
          );
          return;
        }

        // It had not read the new file yet, or does not say. Stop at once and give it longer.
        await vscode.commands.executeCommand(STOP);
      }
    } finally {
      this.starting -= 1;
      progress.dispose();
    }

    void vscode.window.showWarningMessage(
      `Prophet is not using ${name} yet, so its uploads are still stopped. Reload the window, ` +
        'and check that Prophet is set to use dw.json.',
    );
  }

  /**
   * Follow uploads that Prophet starts by itself, which it does when a window opens.
   *
   * It says nothing when it starts, so it is asked, but only until it has started or it is clear
   * that it will not. A file saved before that is part of the first upload.
   */
  async watch(read: () => Session): Promise<void> {
    if (this.watching || this.starting > 0 || !startsByItself()) {
      return;
    }
    this.watching = true;
    const early = new EarlySaves();
    const giveUpAt = Date.now() + this.waits.begin;
    let lookedAt: number | undefined;
    try {
      while (!this.closed && this.starting === 0 && Date.now() < giveUpAt && startsByItself()) {
        const now = Date.now();
        // Asking before it is active would make the editor load it.
        const log = isActive() ? await this.log() : undefined;
        const said = sinceStart(log ?? '');
        if (isWatching(said) && lookedAt === undefined) {
          // It was ready before anybody could be told to wait.
          return;
        }
        const address = addressIn(said);
        if (address !== undefined && !hasStopped(said)) {
          early.countFrom(lookedAt);
          await this.follow(this.nameAt(address, read()), early);
          return;
        }
        lookedAt = now;
        await pause(this.waits.poll);
      }
    } finally {
      this.watching = false;
      early.dispose();
    }
  }

  /**
   * Notice uploads started with Prophet's own command.
   *
   * It announces nothing, and asking all the time is not an option: Prophet reports every use of
   * its tools to its maker. So it is asked when its output moves, which an editor only says while
   * that is open, and when a cartridge file is saved, which is when it matters.
   */
  attend(read: () => Session): void {
    const files = vscode.workspace.createFileSystemWatcher(CARTRIDGE_FILES);
    const saved = (uri: vscode.Uri): void => {
      if (!isActive() || !isUploaded(uri.fsPath)) {
        return;
      }
      this.changed.add(uri.fsPath);
      this.changedFrom ??= Date.now();
      this.lookIn(Math.max(this.waits.gather, this.lookedAt + this.waits.quiet - Date.now()), read);
    };
    const said = ({ uri }: vscode.TextDocument): void => {
      if (uri.scheme === 'output' && uri.toString().includes(PROPHET_ID)) {
        this.lookIn(this.waits.gather, read);
      }
    };
    this.listeners.push(
      files,
      files.onDidChange(saved),
      files.onDidCreate(saved),
      vscode.workspace.onDidOpenTextDocument(said),
      vscode.workspace.onDidChangeTextDocument(({ document }) => said(document)),
    );
  }

  private lookIn(ms: number, read: () => Session): void {
    const at = Date.now() + ms;
    if (this.closed || (this.nextLook !== undefined && this.nextLook.at <= at)) {
      return;
    }
    clearTimeout(this.nextLook?.timer);
    const timer = setTimeout(() => {
      this.nextLook = undefined;
      void this.look(read);
    }, ms);
    timer.unref();
    this.nextLook = { at, timer };
  }

  private async look(read: () => Session): Promise<void> {
    const changed = this.changed;
    const from = this.changedFrom;
    this.changed = new Set();
    this.changedFrom = undefined;
    // Followed already, by something that watches the files itself.
    if (this.closed || this.watching || this.starting > 0 || !isActive()) {
      return;
    }
    this.watching = true;
    try {
      const said = sinceStart((await this.log()) ?? '');
      this.lookedAt = Date.now();
      const address = addressIn(said);
      if (
        address === undefined ||
        hasStopped(said) ||
        isWatching(said) ||
        (this.failure !== undefined && said.startsWith(this.failure))
      ) {
        return;
      }
      const early = new EarlySaves();
      early.include(changed);
      // A file is reported a moment after it was written.
      early.countFrom(from === undefined ? undefined : from - 2000);
      await this.follow(this.nameAt(address, read()), early);
    } finally {
      this.watching = false;
    }
  }

  private nameAt(address: string, session: Session): string {
    return session.kind === 'ready' ? nameFor(address, session) : shortenHostname(address);
  }

  /** Stop following. Prophet itself is left alone. */
  dispose(): void {
    clearTimeout(this.nextLook?.timer);
    for (const listener of this.listeners) {
      listener.dispose();
    }
    this.closed = true;
    // A start that is still waiting gives way too.
    this.starts += 1;
  }

  /**
   * Follow uploads that have started until saves count.
   *
   * Prophet uploads every cartridge first and only then watches for changes. A file saved in
   * between never reaches the sandbox, and Prophet does not say so.
   *
   * @param ours set when uploads were started here, for a target that was promised.
   * @param turn which start from here this is, to give way to a newer one.
   */
  private async follow(
    name: string,
    early: EarlySaves,
    ours?: Ready,
    turn?: number,
  ): Promise<void> {
    const expected = ours?.codeVersion;
    const showStatus = (text: string): vscode.Disposable =>
      vscode.window.setStatusBarMessage(`$(sync~spin) ${text}`);
    let status = showStatus(`Uploading all cartridges to ${name}. Wait before saving…`);
    const giveUpAt = Date.now() + this.waits.finish;
    let reported = false;
    let connected = false;
    let retrying = false;
    // Remembered, because the line leaves its short log.
    let began = false;
    try {
      do {
        const log = await this.log();
        if (this.closed || (ours === undefined ? this.starting > 0 : turn !== this.starts)) {
          return;
        }
        if (log === undefined && !reported) {
          vscode.window.setStatusBarMessage(
            `$(check) Prophet has started on ${name}. Saves count once its first upload is done`,
            8000,
          );
          return;
        }
        reported = true;
        const said = sinceStart(log ?? '');
        if (hasStopped(said)) {
          // Something else took over, and says so itself.
          return;
        }
        began ||= said.includes('Start uploading cartridges');
        const version = versionIn(said);
        const address = addressIn(said);
        let wrong: string | undefined;
        if (ours !== undefined && address !== undefined && address !== ours.hostname) {
          if (readTargets(readDwJson(ours.file).parsed).hostname !== ours.hostname) {
            // The file moved on, and Prophet with it.
            return;
          }
          wrong = `Prophet started on ${nameFor(address, ours)} and dw.json says ${name}`;
        } else if (version !== undefined && expected !== undefined && version !== expected) {
          wrong = `Prophet started on code version "${version}" and dw.json says "${expected}"`;
        }
        if (ours !== undefined && wrong !== undefined) {
          await vscode.commands.executeCommand(STOP);
          this.waiting = true;
          const again = `Start uploading to ${name}`;
          // Not waited for, or it would still say that uploads are running.
          this.startWhen(
            vscode.window.showWarningMessage(
              `${wrong}, so its uploads were stopped again.`,
              again,
            ),
            again,
            ours,
          );
          return;
        }
        if (isWatching(said)) {
          vscode.window.setStatusBarMessage(`$(check) Ready: saves now upload to ${name}`, 6000);
          early.warn(name);
          return;
        }
        const refused = refusal(said);
        // Trying again helps with a bad connection, and not with these two.
        if (hasGivenUp(said) || refused === 'sign-in' || refused === 'code version') {
          this.failure = said;
          void vscode.window.showWarningMessage(whyNot(name, refused, began));
          return;
        }
        if (refused !== undefined && !retrying) {
          retrying = true;
          status.dispose();
          status = showStatus(`Prophet is trying to connect to ${name} again. Wait before saving…`);
        } else if (refused === undefined && retrying) {
          retrying = false;
          status.dispose();
          status = showStatus(`Uploading all cartridges to ${name}. Wait before saving…`);
        }
        connected ||= version !== undefined || refused !== undefined;
        // Often until the version is known, because a wrong one has to be stopped quickly.
        await pause(connected ? this.waits.poll : Math.min(250, this.waits.poll));
      } while (Date.now() < giveUpAt);
    } finally {
      status.dispose();
      early.dispose();
    }
  }

  /**
   * Whether uploads that were just started go to this address. Not being told counts as no,
   * except for a version of Prophet that never says.
   */
  private async confirm(hostname: string): Promise<boolean> {
    const giveUpAt = Date.now() + this.waits.confirm;
    do {
      const log = await this.log();
      if (log === undefined) {
        return true;
      }
      const using = runningAddress(log);
      if (using !== undefined) {
        return using === hostname;
      }
      await pause(Math.min(250, this.waits.poll));
    } while (!this.closed && Date.now() < giveUpAt);
    return false;
  }

  /** Wait until Prophet has had time to read the file. */
  private async settle(): Promise<void> {
    // Looked at again after each wait, because the file can change during one.
    for (;;) {
      const remaining = this.changedAt + this.waits.change - Date.now();
      if (remaining <= 0) {
        return;
      }
      await pause(remaining);
    }
  }
}
