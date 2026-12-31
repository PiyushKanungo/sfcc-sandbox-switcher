/**
 * Noticing changes the workspace file watcher does not report.
 *
 * That watcher only sees files inside the open folders, and a personal sandbox list is usually
 * somewhere else: after an entry was added there, the status bar kept marking the sandbox as
 * unknown. Events can also be lost, for instance on a network drive.
 *
 * So the personal list gets a watcher of its own, and the few files the status bar was read from
 * are checked every few seconds. Only their timestamps are looked at. Searching the project again
 * that often would be felt in a large one.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

/** Short enough that a missed change is not acted on, long enough to cost nothing. */
export const CHECK_EVERY_MS = 3000;

async function stamp(file: string): Promise<string> {
  try {
    const { mtimeMs, ctimeMs, size } = await fs.promises.stat(file);
    return `${mtimeMs}:${ctimeMs}:${size}`;
  } catch {
    // Missing is a state like any other: a file that appears or goes away is a change.
    return 'missing';
  }
}

export class FileChanges implements vscode.Disposable {
  private readonly timer: NodeJS.Timeout;
  private stamps = new Map<string, string>();
  private checking = false;
  private listFile: string | undefined;
  private listWatcher: vscode.FileSystemWatcher | undefined;

  constructor(private readonly changed: () => void) {
    this.timer = setInterval(() => void this.check(), CHECK_EVERY_MS);
    // Never a reason to keep the process alive.
    this.timer.unref();
  }

  /**
   * Say which files the status bar now depends on.
   *
   * Stamps are only ever taken by a check, never here, so a change that lands while the files
   * are being read is still found. The price is one extra read after each change.
   */
  follow(listFile: string, others: readonly string[]): void {
    this.watchList(listFile);
    const files = new Set([listFile, ...others]);
    for (const file of this.stamps.keys()) {
      if (!files.has(file)) {
        this.stamps.delete(file);
      }
    }
    for (const file of files) {
      if (!this.stamps.has(file)) {
        this.stamps.set(file, '');
      }
    }
  }

  private watchList(file: string): void {
    if (file === this.listFile) {
      return;
    }
    this.listWatcher?.dispose();
    this.listFile = file;
    this.listWatcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(path.dirname(file)), path.basename(file)),
    );
    this.listWatcher.onDidChange(this.changed);
    this.listWatcher.onDidCreate(this.changed);
    this.listWatcher.onDidDelete(this.changed);
  }

  private async check(): Promise<void> {
    // A slow drive must not queue up one check behind another.
    if (this.checking) {
      return;
    }
    this.checking = true;
    try {
      let different = false;
      for (const file of [...this.stamps.keys()]) {
        const now = await stamp(file);
        const before = this.stamps.get(file);
        if (before === undefined || before === now) {
          continue;
        }
        this.stamps.set(file, now);
        different = true;
      }
      if (different) {
        this.changed();
      }
    } finally {
      this.checking = false;
    }
  }

  dispose(): void {
    clearInterval(this.timer);
    this.listWatcher?.dispose();
  }
}
