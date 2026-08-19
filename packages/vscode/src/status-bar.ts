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
        this.item.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
        this.item.show();
        return;

      case 'unreadable':
        this.item.text = '$(error) dw.json';
        this.item.tooltip = new vscode.MarkdownString(
          ['**SFCC Sandbox Switcher**', '', session.message].join('\n'),
        );
        this.item.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
        this.item.show();
        return;

      case 'ready':
        this.renderReady(session);
        return;
    }
  }

  private renderReady(session: Session & { kind: 'ready' }): void {
    if (session.hostname === undefined) {
      this.item.text = '$(server) no sandbox';
      this.item.tooltip = new vscode.MarkdownString(
        [
          '**SFCC Sandbox Switcher**',
          '',
          '`dw.json` has no hostname. Click to choose a sandbox.',
        ].join('\n'),
      );
      this.item.backgroundColor = undefined;
      this.item.show();
      return;
    }

    const short = shortenHostname(session.hostname);
    const isProtected = session.active?.protected === true;
    const unknown = session.active === undefined;

    const icon = isProtected ? '$(shield)' : '$(server)';
    const version = session.codeVersion === undefined ? '' : ` · ${session.codeVersion}`;
    const marker = unknown ? ' $(question)' : '';

    this.item.text = `${icon} ${short}${version}${marker}`;
    this.item.backgroundColor = isProtected
      ? new vscode.ThemeColor('statusBarItem.warningBackground')
      : undefined;

    const lines = [
      '**Active SFCC sandbox**',
      '',
      `Host: \`${session.hostname}\``,
    ];
    if (session.codeVersion !== undefined) {
      lines.push(`Code version: \`${session.codeVersion}\``);
    }
    if (session.active !== undefined) {
      lines.push(`Sandbox: ${session.active.label ?? session.active.id}`);
    }
    if (isProtected) {
      lines.push('', '$(shield) **Protected** — switching here asks for confirmation.');
    }
    if (unknown) {
      lines.push(
        '',
        '$(question) This host is not in your sandbox list. It may have been edited by hand.',
      );
    }
    if (session.exposure.kind === 'exposed') {
      lines.push(
        '',
        '$(warning) `dw.json` is not covered by `.gitignore` — it holds your password in plaintext.',
      );
    }
    lines.push('', 'Click to switch sandbox.');

    const tooltip = new vscode.MarkdownString(lines.join('\n'));
    tooltip.supportThemeIcons = true;
    this.item.tooltip = tooltip;
    this.item.show();
  }

  dispose(): void {
    this.item.dispose();
  }
}
