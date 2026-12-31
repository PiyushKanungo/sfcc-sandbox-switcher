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
  sandboxLabel,
  shortenHostname,
} from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { EarlySaves } from './early-saves';
import type { Session } from './session';

const PROPHET_ID = 'SqrTT.prophet';
const START = 'extension.prophet.command.enable.upload';
const STOP = 'extension.prophet.command.disable.upload';
const STATUS_TOOL = 'sfcc_upload_status';

/** How long to wait for Prophet, in milliseconds. */
export interface Waits {
  /**
   * After a change of address. Prophet waits a second after a change and then searches the
   * project, so starting uploads the instant the file is written starts them on the old
   * sandbox. Only the first wait: the address is checked afterwards, because a large project
   * takes longer.
   */
  address: number;
  /**
   * After a change that kept the address, such as a new code version or password. Prophet says
   * which address it starts with and nothing about the rest, so there is no telling whether it
   * has read them. On a real project 2.5 seconds was too short, and 12 was enough.
   */
  details: number;
  /** Between two looks at how far the first upload is. */
  poll: number;
  /** For the first upload. Long, because it can also be waiting for an answer from the person. */
  finish: number;
}

const WAITS: Waits = { address: 2500, details: 12_000, poll: 2000, finish: 30 * 60_000 };
const ATTEMPTS = 6;

type Ready = Session & { kind: 'ready' };

/** What stopping achieved. `unknown` when Prophet cannot say whether it was uploading. */
type Stopped = 'stopped' | 'idle' | 'unknown' | 'failed';

/** The part of a target Prophet captures when uploads start. */
function signature(session: Ready): string {
  return JSON.stringify([session.hostname, session.codeVersion]);
}

function nameOf(session: Ready): string {
  return session.active === undefined
    ? shortenHostname(session.hostname ?? '')
    : sandboxLabel(session.active);
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** What Prophet said since uploads last started. */
function sinceStart(log: string): string {
  return log.slice(Math.max(0, log.lastIndexOf("dw.json hostname: '")));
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

/** Prophet tries a few times and says so. An error that is not followed by that is the end. */
function hasGivenUp(log: string): boolean {
  return log.lastIndexOf('\nError: ') > log.lastIndexOf('\nTrying to re-upload');
}

export class ProphetUploads {
  /** Each file when last seen, to recognise a change made elsewhere. */
  private readonly seen = new Map<string, Ready>();
  /**
   * When a file last stopped saying something about an address. Prophet may still hold what it
   * said, and with the same address it would not show.
   */
  private readonly replacedAt = new Map<string, number>();
  /** Counts starts, so one that is still waiting gives way to a newer one. */
  private starts = 0;
  /** Uploads we stopped that have not been started since. */
  private waiting = false;
  private writtenAt = 0;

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
      this.writtenAt = Date.now();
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
      previous?.hostname !== undefined &&
      JSON.stringify(previous.dwJson) !== JSON.stringify(session.dwJson)
    ) {
      this.replacedAt.set(previous.hostname, Date.now());
    }
    return previous;
  }

  private async stop(): Promise<Stopped> {
    if (vscode.extensions.getExtension(PROPHET_ID)?.isActive !== true) {
      return 'idle';
    }

    const before = await this.log();
    try {
      await vscode.commands.executeCommand(STOP);
    } catch {
      return 'failed';
    } finally {
      this.writtenAt = Date.now();
    }
    const after = await this.log();

    if (before === undefined || after === undefined) {
      const enabled = vscode.workspace
        .getConfiguration('extension.prophet')
        .get<boolean>('upload.enabled');
      return enabled === true ? 'stopped' : 'unknown';
    }
    // Prophet only writes "Stopping" when there was something to stop.
    return after !== before && /Stopping\s*$/.test(after) ? 'stopped' : 'idle';
  }

  /** Prophet's recent upload messages, or undefined when this version cannot report them. */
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
          timer = setTimeout(() => resolve(undefined), 3000);
        }),
      ]);
      return result?.content
        .map((part) => (part as { value?: unknown }).value)
        .filter((value): value is string => typeof value === 'string')
        .join('\n');
    } catch {
      return undefined;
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
    const turn = this.starts;
    const progress = vscode.window.setStatusBarMessage(
      `$(sync~spin) Starting uploads to ${name} once Prophet has read dw.json…`,
    );
    try {
      for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
        await this.settle(hostname);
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
        const using = this.addressIn(await this.log());
        if (using === undefined || using === hostname) {
          this.waiting = false;
          progress.dispose();
          await this.follow(offered, target.codeVersion);
          return;
        }

        // It had not read the new file yet. Stop at once and give it longer.
        await vscode.commands.executeCommand(STOP);
        this.writtenAt = Date.now();
      }
    } finally {
      progress.dispose();
    }

    void vscode.window.showWarningMessage(
      `Prophet is not using ${name} yet, so its uploads are still stopped. Reload the window, ` +
        'and check that Prophet is set to use dw.json.',
    );
  }

  /**
   * Follow uploads that were just started until saves count.
   *
   * Prophet uploads every cartridge first and only then watches for changes. A file saved in
   * between never reaches the sandbox, and Prophet does not say so.
   */
  private async follow(started: Ready, expected: string | undefined): Promise<void> {
    const name = nameOf(started);
    const early = new EarlySaves();
    const status = vscode.window.setStatusBarMessage(
      `$(sync~spin) Uploading all cartridges to ${name}. Wait before saving…`,
    );
    const giveUpAt = Date.now() + this.waits.finish;
    let reported = false;
    let connected = false;
    try {
      do {
        const log = await this.log();
        if (log === undefined && !reported) {
          vscode.window.setStatusBarMessage(
            `$(check) Prophet has started on ${name}. Saves count once its first upload is done`,
            8000,
          );
          return;
        }
        reported = true;
        const said = sinceStart(log ?? '');
        if (/^(Stopping|Restarting)$/m.test(said)) {
          // Something else took over, and says so itself.
          return;
        }
        if (said.includes('Unable validate connection!')) {
          void vscode.window.showWarningMessage(
            `Prophet could not connect to ${name}, so nothing is being uploaded. Check its code ` +
              'version and its password or key.',
          );
          return;
        }
        const version = versionIn(said);
        if (version !== undefined && expected !== undefined && version !== expected) {
          await vscode.commands.executeCommand(STOP);
          this.waiting = true;
          const again = `Start uploading to ${name}`;
          // Not waited for, or it would still say that uploads are running.
          this.startWhen(
            vscode.window.showWarningMessage(
              `Prophet started on code version "${version}" and dw.json says "${expected}", so its ` +
                'uploads were stopped again.',
              again,
            ),
            again,
            started,
          );
          return;
        }
        if (isWatching(said)) {
          vscode.window.setStatusBarMessage(`$(check) Ready: saves now upload to ${name}`, 6000);
          early.warn(name);
          return;
        }
        if (hasGivenUp(said)) {
          void vscode.window.showWarningMessage(
            `Prophet stopped before it had uploaded everything to ${name}. The reason is in its ` +
              'output, under "Prophet Uploader".',
          );
          return;
        }
        connected ||= version !== undefined;
        // Often until the version is known, because a wrong one has to be stopped quickly.
        await pause(connected ? this.waits.poll : Math.min(250, this.waits.poll));
      } while (Date.now() < giveUpAt);
    } finally {
      status.dispose();
      early.dispose();
    }
  }

  /** The address uploads last started with, from Prophet's own messages. */
  private addressIn(log: string | undefined): string | undefined {
    const addresses = [...(log ?? '').matchAll(/dw\.json hostname: '([^']*)'/g)];
    return addresses[addresses.length - 1]?.[1]?.trim().toLowerCase();
  }

  /** Wait until Prophet has read the file, or until starting it would show that it has not. */
  private async settle(hostname: string): Promise<void> {
    const reports = (await this.log()) !== undefined;
    // Looked at again after each wait, because the file can change during one.
    for (;;) {
      const until = Math.max(
        this.writtenAt + (reports ? this.waits.address : this.waits.details),
        (this.replacedAt.get(hostname) ?? 0) + this.waits.details,
      );
      const remaining = until - Date.now();
      if (remaining <= 0) {
        return;
      }
      await pause(remaining);
    }
  }
}
