/**
 * The active-sandbox indicator (R1, A7).
 *
 * This is the product. Everything else saves typing; this is what stops a developer from
 * uploading to the wrong instance because they forgot they switched on Friday. It follows
 * from that purpose that the indicator is loud when the target is dangerous and quiet when
 * it is routine:
 *
 * - a protected instance gets the warning background, so a shared box never looks like a
 *   personal one at a glance;
 * - a target that is not in the sandbox list is marked, since an unrecognised hostname
 *   usually means a hand edit nobody remembers making;
 * - when there is no connection file at all, the item hides rather than showing a
 *   reassuring-looking nothing.
 */

import { shortenHostname } from '@dw-json-manager/core';
import * as vscode from 'vscode';
import { describeMismatch } from './mismatch-warning';
import type { Session } from './session';

export class StatusBar {
  private item: vscode.StatusBarItem;
  /** Settings the item was created with; alignment and priority are fixed once created. */
  private placement: { alignment: vscode.StatusBarAlignment; priority: number };
  /** Last rendered session, so the item can be rebuilt without waiting for a refresh. */
  private lastSession: Session | undefined;

  constructor() {
    this.placement = StatusBar.readPlacement();
    this.item = StatusBar.createItem(this.placement);
  }

  private static readPlacement(): {
    alignment: vscode.StatusBarAlignment;
    priority: number;
  } {
    const configuration = vscode.workspace.getConfiguration('sfccSandboxSwitcher');
    return {
      alignment:
        configuration.get<string>('statusBar.alignment') === 'left'
          ? vscode.StatusBarAlignment.Left
          : vscode.StatusBarAlignment.Right,
      priority: configuration.get<number>('statusBar.priority') ?? 100,
    };
  }

  private static createItem(placement: {
    alignment: vscode.StatusBarAlignment;
    priority: number;
  }): vscode.StatusBarItem {
    const item = vscode.window.createStatusBarItem(placement.alignment, placement.priority);
    item.command = 'sfccSandboxSwitcher.switch';
    return item;
  }

  /**
   * Re-create the item if its placement settings changed.
   *
   * VS Code fixes alignment and priority when a status bar item is created, so the only way
   * to move one is to replace it. Without this, changing the setting appears to do nothing
   * until the window is reloaded — which reads as the setting being broken.
   */
  applyConfiguration(): void {
    const placement = StatusBar.readPlacement();
    if (
      placement.alignment === this.placement.alignment &&
      placement.priority === this.placement.priority
    ) {
      return;
    }

    this.item.dispose();
    this.placement = placement;
    this.item = StatusBar.createItem(placement);

    if (this.lastSession !== undefined) {
      this.render(this.lastSession);
    }
  }

  render(session: Session): void {
    this.lastSession = session;

    switch (session.kind) {
      case 'none':
        // No connection file: say nothing rather than imply something (A7).
        this.item.hide();
        return;

      case 'unwritable':
        this.item.text = '$(warning) dw.js';
        this.item.tooltip = new vscode.MarkdownString(
          [
            '**SFCC Sandbox Switcher**',
            '',
            `This project uses a \`dw.js\` module (\`${session.file}\`).`,
            '',
            'Prophet reads it, but this extension will not rewrite a JavaScript module —',
            'doing so safely is not possible. Convert it to `dw.json` to switch sandboxes here.',
          ].join('\n'),
        );
        // Deliberately uncoloured. A dw.js project is not a dangerous target, it is a
        // permanent property of the project — and a status bar that is orange forever teaches
        // the eye to ignore orange, which is the signal the protected warning depends on.
        this.item.backgroundColor = undefined;
        this.item.accessibilityInformation = {
          label: 'SFCC Sandbox Switcher: this project uses dw.js, which cannot be rewritten',
        };
        this.item.show();
        return;

      case 'unreadable': {
        this.item.text = '$(error) dw.json';
        // appendText, not interpolation: the message leads with an absolute path, and a
        // project directory with underscores in it would silently render as italics.
        const broken = new vscode.MarkdownString('**SFCC Sandbox Switcher**\n\n');
        broken.appendText(session.message);
        this.item.tooltip = broken;
        this.item.accessibilityInformation = {
          label: 'SFCC Sandbox Switcher: dw.json could not be read',
        };
        this.item.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
        this.item.show();
        return;
      }

      case 'ready':
        this.renderReady(session);
        return;
    }
  }

  private renderReady(session: Session & { kind: 'ready' }): void {
    if (session.hostname === undefined) {
      this.item.text = '$(server) No sandbox';
      this.item.tooltip = new vscode.MarkdownString(
        [
          '**SFCC Sandbox Switcher**',
          '',
          '`dw.json` has no address. Click to choose a sandbox.',
        ].join('\n'),
      );
      this.item.backgroundColor = undefined;
      this.item.accessibilityInformation = {
        label: 'SFCC Sandbox Switcher: no sandbox selected',
      };
      this.item.show();
      return;
    }

    const short = shortenHostname(session.hostname);
    const isProtected = session.active?.protected === true;
    const unknown = session.active === undefined;

    const mismatch = describeMismatch(session);

    const icon = isProtected ? '$(shield)' : '$(server)';
    const version = session.codeVersion === undefined ? '' : ` · ${session.codeVersion}`;
    // No question mark when there is no list to be missing from: that state is "new", not
    // "suspicious", and accusing a first-time user of a hand edit is a poor first contact.
    const marker = unknown && session.sandboxes.length > 0 ? ' $(question)' : '';

    // Both, when the tools disagree: naming one would be wrong for whoever uses the other.
    this.item.text =
      mismatch === undefined
        ? `${icon} ${short}${version}${marker}`
        : `$(warning) ${mismatch.prophet} ≠ ${mismatch.salesforce}`;
    this.item.backgroundColor = isProtected || mismatch !== undefined
      ? new vscode.ThemeColor('statusBarItem.warningBackground')
      : undefined;

    // Named for the extension like every other state: this is the tooltip somebody hovers
    // when they are working out which extension owns the item.
    const lines = ['**SFCC Sandbox Switcher**', ''];
    if (session.active !== undefined) {
      // The name first, because it is what the developer thinks in.
      lines.push(`Sandbox: ${session.active.label ?? session.active.id}`);
    }
    lines.push(`Address: \`${session.hostname}\``);
    if (session.codeVersion !== undefined) {
      lines.push(`Code version: \`${session.codeVersion}\``);
    }
    if (mismatch !== undefined) {
      lines.push(
        '',
        `$(warning) **Your tools disagree.** Prophet uses \`${mismatch.prophet}\`, and ` +
          `Salesforce's tools use \`${mismatch.salesforce}\`. Choose a sandbox to put them all on it.`,
      );
    }
    if (isProtected) {
      lines.push('', '$(shield) **Protected** — switching here asks for confirmation.');
    }
    if (unknown) {
      // An empty list is a first run, not a suspicion. Telling somebody their file "may have
      // been edited by hand" on first contact accuses them of something they did not do.
      lines.push(
        '',
        session.sandboxes.length === 0
          ? '$(add) No sandboxes saved yet. Click to save this one.'
          : '$(question) This address is not in your sandbox list. It may have been edited by hand.',
      );
    }
    if (session.exposure.kind === 'exposed') {
      lines.push(
        '',
        '$(warning) `dw.json` is not covered by `.gitignore` — it holds your password in plaintext.',
      );
    }
    // The picker is the whole product, and nothing else in the running extension says what
    // else is behind it.
    lines.push('', 'Click to switch sandbox, or to open Business Manager, logs and storefronts.');

    const tooltip = new vscode.MarkdownString(lines.join('\n'));
    tooltip.supportThemeIcons = true;
    this.item.tooltip = tooltip;

    // The item *is* the product, and both of its risk signals are carried entirely by
    // codicons, which a screen reader renders as nothing at all.
    this.item.accessibilityInformation = {
      label: [
        `Active SFCC sandbox ${short}`,
        session.codeVersion === undefined ? undefined : `code version ${session.codeVersion}`,
        mismatch === undefined
          ? undefined
          : `but Salesforce's tools use ${mismatch.salesforce}`,
        isProtected ? 'protected' : undefined,
        unknown
          ? session.sandboxes.length === 0
            ? 'not saved to your sandbox list'
            : 'not in your sandbox list'
          : undefined,
      ]
        .filter((part): part is string => part !== undefined)
        .join(', '),
    };
    this.item.show();
  }

  dispose(): void {
    this.item.dispose();
  }
}
