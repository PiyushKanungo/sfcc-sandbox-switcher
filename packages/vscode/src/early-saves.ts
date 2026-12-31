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

/** With its cartridge, because cartridges replace each other's files under the same name. */
function nameOf(file: string): string {
  const cartridge = /[\\/]([^\\/]+)[\\/]cartridge[\\/]/.exec(file)?.[1];
  return `${path.basename(file)}${cartridge === undefined ? '' : ` (${cartridge})`}`;
}

export class EarlySaves implements vscode.Disposable {
  private since = Date.now();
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

  /** Leave out what was saved before the upload began, when that is known. */
  countFrom(time: number | undefined): void {
    this.since = time ?? this.since;
  }

  /** Name them, now that saving them again helps. */
  warn(sandbox: string): void {
    const changed = [...this.files].filter((file) => this.isChanged(file));
    if (changed.length === 0) {
      return;
    }
    const names = changed.slice(0, NAMED).map(nameOf);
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
