/**
 * The window's side of the `sandbox` command: say what is in use, and do the switches asked for.
 *
 * Only while AI tools are connected. Without that nothing is written and nothing is watched.
 */

import { locateDwJson, sandboxLabel, shortenHostname } from '@dw-json-manager/core';
import type { Sandbox } from '@dw-json-manager/core';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { describeMismatch } from '../mismatch-warning';
import type { ProphetUploads } from '../prophet';
import type { SecretStorageCredentialStore } from '../secret-storage';
import type { Session } from '../session';
import { NotSwitched, switchTo } from '../switch';
import { isInstalled, removeIfEmpty } from './launcher';
import {
  ANSWER,
  DIFFERENT_VERSION,
  PROTOCOL,
  type NamedSandbox,
  REQUEST,
  STATE_FILE,
  type SwitchAnswer,
  type SwitchRequest,
  TAKEN,
  connectionFileFor,
  type WindowState,
  describe,
  isInside,
  isRunning,
  realPath,
  windowsDir,
  writeWhole,
} from './mailbox';

/** In case the system does not report a new file, as on some network drives. */
const LOOK_EVERY_MS = 2000;

type Ready = Session & { kind: 'ready' };

const named = (sandbox: Sandbox): NamedSandbox => ({
  id: sandbox.id,
  ...(sandbox.label === undefined ? {} : { label: sandbox.label }),
  protected: sandbox.protected,
});

/**
 * The folders this window's status bar speaks for.
 *
 * With several folders open, one that has a `dw.json` of its own is another project. An AI tool
 * working there must not switch this one.
 */
function foldersFor(session: Session): string[] {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const file = 'file' in session ? session.file : undefined;
  return folders
    .map((folder) => folder.uri.fsPath)
    .filter((folder) => {
      if (folders.length === 1 || (file !== undefined && isInside(folder, file))) {
        return true;
      }
      return locateDwJson(folder).kind === 'none';
    })
    .map(realPath);
}

function stateOf(session: Session, folders: string[]): WindowState {
  return {
    protocol: PROTOCOL,
    folders,
    ...('file' in session ? { file: realPath(session.file) } : {}),
    ...contentsOf(session),
  };
}

function contentsOf(session: Session): Omit<WindowState, 'protocol' | 'folders' | 'file'> {
  switch (session.kind) {
    case 'none':
      return { problem: 'This project has no dw.json.', sandboxes: [] };
    case 'unwritable':
      return { problem: 'This project uses dw.js, which cannot be switched.', sandboxes: [] };
    case 'unreadable':
      return { problem: 'dw.json could not be read. It needs fixing first.', sandboxes: [] };
    case 'ready': {
      const mismatch = describeMismatch(session);
      return {
        project: session.projectDir,
        ...(session.hostname === undefined ? {} : { hostname: session.hostname }),
        ...(session.codeVersion === undefined ? {} : { codeVersion: session.codeVersion }),
        ...(session.active === undefined ? {} : { current: named(session.active) }),
        ...(mismatch === undefined
          ? {}
          : {
              disagreement:
                `Warning: Prophet uses ${mismatch.prophet}, and Salesforce's tools use ` +
                `${mismatch.salesforce}. Switching puts them on the same one.`,
            }),
        sandboxes: session.sandboxes.map(named),
      };
    }
  }
}

/** Find a saved sandbox by its id, name or address. Never by part of one. */
function findSandbox(session: Ready, name: string): Sandbox {
  const wanted = name.trim().toLowerCase();
  const byId = session.sandboxes.find((sandbox) => sandbox.id.toLowerCase() === wanted);
  const matches =
    byId !== undefined
      ? [byId]
      : session.sandboxes.filter((sandbox) =>
          [sandbox.label, sandbox.hostname, shortenHostname(sandbox.hostname)].some(
            (candidate) => candidate?.toLowerCase() === wanted,
          ),
        );
  if (matches.length === 1) {
    return matches[0] as Sandbox;
  }
  const known = session.sandboxes.map((sandbox) => sandbox.id).join(', ');
  throw new NotSwitched(
    matches.length > 1
      ? `More than one sandbox is called that. Use one of: ${matches.map((m) => m.id).join(', ')}.`
      : known === ''
        ? 'No sandboxes are saved yet. The person has to add them in VS Code first.'
        : `No saved sandbox is called that. Available: ${known}.`,
  );
}

export interface RequestContext {
  read: () => Session;
  refresh: () => void;
  secrets: SecretStorageCredentialStore;
  uploads: ProphetUploads;
}

export class AiRequests implements vscode.Disposable {
  private readonly dir: string;
  private folders: { key: string; paths: string[] } | undefined;
  private written: string | undefined;
  private watcher: fs.FSWatcher | undefined;
  private timer: NodeJS.Timeout | undefined;
  private busy = false;

  constructor(
    private readonly home: string,
    private readonly context: RequestContext,
  ) {
    this.dir = path.join(windowsDir(home), String(process.pid));
  }

  /** Write down what the status bar shows. Called after every refresh. */
  update(session: Session): void {
    try {
      if (!isInstalled(this.home)) {
        this.stop();
        return;
      }
      this.start();
      const state = JSON.stringify(stateOf(session, this.foldersOf(session)));
      if (state !== this.written) {
        writeWhole(path.join(this.dir, STATE_FILE), JSON.parse(state));
        this.written = state;
      }
    } catch {
      // A home folder that cannot be written to must not take the status bar down with it. The
      // command then says that no window is open.
      this.stop();
    }
  }

  /** Searching every folder is only worth repeating when the answer could have changed. */
  private foldersOf(session: Session): string[] {
    const key = JSON.stringify([
      (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath),
      'file' in session ? session.file : '',
    ]);
    if (this.folders?.key !== key) {
      this.folders = { key, paths: foldersFor(session) };
    }
    return this.folders.paths;
  }

  private start(): void {
    if (this.timer !== undefined) {
      return;
    }
    // Private to this user: whatever is put in here is acted on.
    fs.mkdirSync(windowsDir(this.home), { recursive: true, mode: 0o700 });
    this.removeClosedWindows();
    fs.rmSync(this.dir, { recursive: true, force: true });
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });

    this.timer = setInterval(() => this.look(), LOOK_EVERY_MS);
    this.timer.unref();
    this.watcher = fs.watch(this.dir, () => this.look());
    this.watcher.on('error', () => this.watcher?.close());
  }

  private stop(): void {
    if (this.timer === undefined) {
      return;
    }
    clearInterval(this.timer);
    this.timer = undefined;
    this.watcher?.close();
    this.watcher = undefined;
    this.written = undefined;
    try {
      fs.rmSync(this.dir, { recursive: true, force: true });
    } catch {
      // The next window to open clears it away.
    }
    if (!isInstalled(this.home)) {
      removeIfEmpty(windowsDir(this.home));
    }
  }

  private removeClosedWindows(): void {
    for (const name of fs.readdirSync(windowsDir(this.home))) {
      if (/^\d+$/.test(name) && !isRunning(Number(name))) {
        fs.rmSync(path.join(windowsDir(this.home), name), { recursive: true, force: true });
      }
    }
  }

  private look(): void {
    if (!isInstalled(this.home)) {
      // Disconnected from another window, or uninstalled.
      this.stop();
      return;
    }
    let names: string[];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return;
    }
    for (const name of names.filter((candidate) => candidate.endsWith(REQUEST))) {
      const id = path.join(this.dir, name.slice(0, -REQUEST.length));
      try {
        // Taking it is what makes it ours: the command removes it when it stops waiting.
        fs.renameSync(id + REQUEST, id + TAKEN);
      } catch {
        continue;
      }
      void this.answer(id);
    }
  }

  private async answer(id: string): Promise<void> {
    let answer: SwitchAnswer;
    try {
      const request = JSON.parse(fs.readFileSync(id + TAKEN, 'utf8')) as SwitchRequest;
      fs.unlinkSync(id + TAKEN);
      answer = { ok: true, message: await this.oneAtATime(request) };
    } catch (error) {
      answer = {
        ok: false,
        message: error instanceof NotSwitched ? error.message : `Not switched: ${(error as Error).message}`,
      };
    }
    try {
      writeWhole(id + ANSWER, answer);
    } catch {
      // The window is closing, or the tools were disconnected. Nobody is left to tell.
    }
  }

  private async oneAtATime(request: SwitchRequest): Promise<string> {
    if (this.busy) {
      throw new NotSwitched('VS Code is still busy with an earlier request. Try again after it.');
    }
    this.busy = true;
    try {
      return await this.switch(request);
    } finally {
      this.busy = false;
    }
  }

  private async switch(request: SwitchRequest): Promise<string> {
    if (request.protocol !== PROTOCOL) {
      throw new NotSwitched(DIFFERENT_VERSION);
    }
    const session = this.context.read();
    if (session.kind !== 'ready') {
      throw new NotSwitched(describe(stateOf(session, [])));
    }
    // Checked again here, because another folder may have become the active one since.
    const folder = foldersFor(session).find((candidate) => isInside(candidate, request.cwd));
    const file = folder === undefined ? undefined : connectionFileFor(request.cwd, folder);
    if (folder === undefined || (file !== undefined && file !== realPath(session.file))) {
      throw new NotSwitched(
        `VS Code is working in ${session.projectDir}, which is a different project. ` +
          'Ask the person to open a file from the right one.',
      );
    }

    const sandbox = findSandbox(session, request.name);
    const outcome = await switchTo(
      { kind: 'sandbox', sandbox },
      session,
      this.context.secrets,
      this.context.uploads,
      { stillWanted: () => isRunning(request.pid) },
    );
    if (outcome === undefined) {
      throw new NotSwitched(
        'The person said no in VS Code, so nothing was switched. Do not try again unless they ask.',
      );
    }

    this.context.refresh();
    // Always said out loud: the person may have been looking at the chat, not at VS Code.
    void vscode.window.showInformationMessage(
      `An AI tool switched this project to ${sandboxLabel(sandbox)}.`,
    );
    const after = this.context.read();
    return [
      'Switched.',
      describe(stateOf(after, [])),
      ...(this.context.uploads.stopped
        ? ['Prophet uploads are stopped. The person starts them again from the message in VS Code.']
        : []),
    ].join('\n');
  }

  dispose(): void {
    this.stop();
  }
}
