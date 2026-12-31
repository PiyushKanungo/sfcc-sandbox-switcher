/**
 * What the extension currently knows about the workspace.
 *
 * Recomputed from disk on every relevant change rather than cached, because the whole point
 * of the status bar is that it tells the truth: a hand edit, a `git checkout`, or another
 * tool rewriting `dw.json` must all be reflected (A8). Reading a small JSON file is cheap
 * enough that caching would buy nothing but staleness.
 *
 * **Multi-root resolution** (PRD §11 open question, resolved here): a single status bar item
 * that follows the active editor's workspace folder, falling back to the first folder. One
 * indicator matches the mental model — "where do my saves go right now" — and the active
 * editor is precisely what determines that for Prophet.
 */

import {
  type DwJson,
  type DwJsonExposure,
  type Sandbox,
  type Storefront,
  type ToolTarget,
  checkGitExposure,
  configProblems,
  loadSandboxes,
  locateDwJson,
  readDwJson,
  resolveActive,
} from '@dw-json-manager/core';
import * as path from 'path';
import * as vscode from 'vscode';

export type Session =
  /** No folder open, or no connection file in it — the indicator hides itself (A7). */
  | { kind: 'none' }
  /** A `dw.js` module was found. Prophet reads it; we refuse to rewrite it (PRD §7). */
  | { kind: 'unwritable'; file: string }
  /** `dw.json` exists but could not be parsed. Reported, never silently ignored. */
  | { kind: 'unreadable'; file: string; message: string }
  | {
      kind: 'ready';
      file: string;
      projectDir: string;
      dwJson: DwJson;
      /** Canonical hostname currently in `dw.json`, if it has one. */
      hostname?: string;
      codeVersion?: string;
      /** Username for the current target, wherever in the file it is written. */
      username?: string;
      /** Set when Salesforce's tools would use something other than the above. */
      salesforce?: ToolTarget;
      /** The configured sandbox matching the current target, when there is one. */
      active?: Sandbox;
      sandboxes: Sandbox[];
      /** Storefronts shared by every sandbox in the list. */
      sites: Storefront[];
      /** The list file those came from, so a write goes where the read came from. */
      sitesFile?: string;
      /** Problems found in the sandbox lists, surfaced on demand rather than as popups. */
      problems: string[];
      exposure: DwJsonExposure;
    };

/**
 * Where the personal sandbox list lives.
 *
 * Blank means the default under the home directory. A user who keeps the file elsewhere has
 * to record that here, since a list the extension cannot find is a list that does not exist.
 */
export function configuredUserListPath(): string | undefined {
  const configured = vscode.workspace
    .getConfiguration('sfccSandboxSwitcher')
    .get<string>('sandboxListPath');
  return configured === undefined || configured.trim() === '' ? undefined : configured.trim();
}

/** Kept for when a page that is not a file has the focus, such as passwords and keys. */
let lastFolder: string | undefined;

/** The workspace folder the user is effectively working in. */
function activeWorkspaceFolder(): vscode.WorkspaceFolder | undefined {
  const activeUri = vscode.window.activeTextEditor?.document.uri;
  if (activeUri !== undefined) {
    const owning = vscode.workspace.getWorkspaceFolder(activeUri);
    if (owning !== undefined) {
      lastFolder = owning.uri.fsPath;
      return owning;
    }
  }
  // Falling straight back to the first folder would move a multi-folder window to another
  // project's dw.json just because the developer clicked on a page.
  const folders = vscode.workspace.workspaceFolders;
  return folders?.find((folder) => folder.uri.fsPath === lastFolder) ?? folders?.[0];
}

/** Read the current state of the workspace from disk. */
export function readSession(): Session {
  const folder = activeWorkspaceFolder();
  if (folder === undefined) {
    return { kind: 'none' };
  }

  const located = locateDwJson(folder.uri.fsPath);
  if (located.kind === 'none') {
    return { kind: 'none' };
  }
  if (located.kind === 'js-unwritable') {
    return { kind: 'unwritable', file: located.path };
  }

  let dwJson: DwJson;
  try {
    dwJson = readDwJson(located.path).parsed;
  } catch (error) {
    return { kind: 'unreadable', file: located.path, message: (error as Error).message };
  }

  const projectDir = path.dirname(located.path);
  const userListPath = configuredUserListPath();
  const list = loadSandboxes({
    projectDir,
    ...(userListPath === undefined ? {} : { userListPath }),
  });
  const active = resolveActive(dwJson, list.sandboxes);

  const session: Session = {
    kind: 'ready',
    file: located.path,
    projectDir,
    dwJson,
    sandboxes: list.sandboxes,
    sites: list.sites,
    ...(list.sitesFile === undefined ? {} : { sitesFile: list.sitesFile }),
    problems: [
      ...list.problems.map((problem) => problem.message),
      ...configProblems(dwJson, located.path),
    ],
    exposure: checkGitExposure(located.path),
  };

  if (active.hostname !== undefined) {
    session.hostname = active.hostname;
  }
  if (active.codeVersion !== undefined) {
    session.codeVersion = active.codeVersion;
  }
  if (active.username !== undefined) {
    session.username = active.username;
  }
  if (active.salesforce !== undefined) {
    session.salesforce = active.salesforce;
  }
  if (active.sandbox !== undefined) {
    session.active = active.sandbox;
  }

  return session;
}
