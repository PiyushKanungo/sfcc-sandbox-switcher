/**
 * Files changed while Prophet was still uploading everything.
 *
 * It takes a while, and a change made in that time may not reach the sandbox. The files on disk
 * are watched rather than the editor, because an AI tool or a build changes them as well.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const NAMED = 3;

export class EarlySaves implements vscode.Disposable {
  private readonly since = Date.now();
  private readonly files = new Set<string>();
  // Prophet only uploads cartridges, and each has its files in a folder of this name.
  private readonly watcher = vscode.workspace.createFileSystemWatcher('**/cartridge/**');

  constructor() {
    const note = (uri: vscode.Uri): void => {
      if (!/[\\/](node_modules|\.git)[\\/]/.test(uri.fsPath)) {
        this.files.add(uri.fsPath);
      }
    };
    this.watcher.onDidChange(note);
    this.watcher.onDidCreate(note);
  }

  /** Name them, now that saving them again helps. */
  warn(sandbox: string): void {
    const changed = [...this.files].filter((file) => this.isChanged(file));
    if (changed.length === 0) {
      return;
    }
    const names = changed.slice(0, NAMED).map((file) => path.basename(file));
    const more = changed.length - names.length;
    const one = changed.length === 1;
    void vscode.window.showWarningMessage(
      `${names.join(', ')}${more > 0 ? ` and ${more} more` : ''} changed before Prophet was ready, ` +
        `so ${one ? 'it' : 'they'} may be missing on ${sandbox}. Save ${one ? 'it' : 'them'} again.`,
    );
  }

  dispose(): void {
    this.watcher.dispose();
  }

  /** Folders are reported too, and so are changes from just before, which were uploaded. */
  private isChanged(file: string): boolean {
    try {
      const stat = fs.statSync(file);
      return stat.isFile() && stat.mtimeMs >= this.since;
    } catch {
      return false;
    }
  }
}
