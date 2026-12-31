/**
 * Saying so when the tools reading `dw.json` are on different sandboxes.
 *
 * Prophet reads the top of the file and Salesforce's tools read the active `configs` entry.
 * When those differ, any single name in the status bar is wrong for somebody. Both are named,
 * and choosing a sandbox puts every tool on it.
 */

import { shortenHostname } from '@dw-json-manager/core';
import * as vscode from 'vscode';
import type { Session } from './session';

/** Both sides of the disagreement, in the shortest form that tells them apart. */
export function describeMismatch(
  session: Session & { kind: 'ready' },
): { prophet: string; salesforce: string } | undefined {
  if (session.hostname === undefined || session.salesforce === undefined) {
    return undefined;
  }
  return session.salesforce.hostname === session.hostname
    ? {
        prophet: `code version ${session.codeVersion ?? ''}`,
        salesforce: `code version ${session.salesforce.codeVersion ?? ''}`,
      }
    : {
        prophet: shortenHostname(session.hostname),
        salesforce: shortenHostname(session.salesforce.hostname),
      };
}

/** Warn once per file and pair, so a new disagreement is reported but the same one is not. */
export function warnAboutMismatch(session: Session, warnedAbout: Set<string>): void {
  if (session.kind !== 'ready') {
    return;
  }
  const mismatch = describeMismatch(session);
  if (mismatch === undefined) {
    return;
  }
  const key = JSON.stringify([session.file, mismatch]);
  if (warnedAbout.has(key)) {
    return;
  }
  warnedAbout.add(key);

  void vscode.window
    .showWarningMessage(
      `dw.json sends your tools to different places. Prophet uses ${mismatch.prophet}, and ` +
        `Salesforce's tools use ${mismatch.salesforce}. Choose a sandbox to put them all on it.`,
      'Choose a sandbox',
    )
    .then((choice) => {
      if (choice === 'Choose a sandbox') {
        void vscode.commands.executeCommand('sfccSandboxSwitcher.switch');
      }
    });
}
