/**
 * The one exposure this extension cannot fix on the user's behalf (R14, A12).
 *
 * `dw.json` necessarily holds the Business Manager password in plaintext — that is the
 * platform's interface, not a choice any tool makes — so a committed connection file is the
 * realistic way a credential becomes public. Everything else here is a guardrail against
 * uploading to the wrong place; this is the guardrail against publishing a password.
 */

import * as vscode from 'vscode';
import type { Session } from './session';

/** Warn once per file per session. A repeat popup teaches people to dismiss without reading. */
export function warnAboutExposure(session: Session, warnedAbout: Set<string>): void {
  if (session.kind !== 'ready' || session.exposure.kind !== 'exposed') {
    return;
  }
  if (
    vscode.workspace
      .getConfiguration('sfccSandboxSwitcher')
      .get<boolean>('warnWhenDwJsonIsCommittable') === false
  ) {
    return;
  }
  if (warnedAbout.has(session.file)) {
    return;
  }
  warnedAbout.add(session.file);

  const repositoryRoot = session.exposure.repositoryRoot;
  const file = session.file;

  void vscode.window
    .showWarningMessage(
      'dw.json holds your Business Manager password in plaintext and is not covered by .gitignore.',
      'Add to .gitignore',
      'Open dw.json',
    )
    .then(async (choice) => {
      if (choice === 'Add to .gitignore') {
        await appendToGitignore(repositoryRoot);
      } else if (choice === 'Open dw.json') {
        await vscode.window.showTextDocument(vscode.Uri.file(file));
      }
    });
}

/** Append a `dw.json` rule to the repository's .gitignore, creating the file if needed. */
async function appendToGitignore(repositoryRoot: string): Promise<void> {
  if (repositoryRoot === '') {
    return;
  }

  const uri = vscode.Uri.file(`${repositoryRoot}/.gitignore`);
  let existing = '';
  try {
    existing = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
  } catch {
    // No .gitignore yet; one will be created.
  }

  const needsNewline = existing !== '' && !existing.endsWith('\n');
  const addition = `${needsNewline ? '\n' : ''}\n# SFCC connection file — contains a plaintext password\ndw.json\n`;

  try {
    await vscode.workspace.fs.writeFile(uri, Buffer.from(existing + addition, 'utf8'));
    void vscode.window.showInformationMessage('Added dw.json to .gitignore.');
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not update .gitignore: ${(error as Error).message}`);
  }
}
