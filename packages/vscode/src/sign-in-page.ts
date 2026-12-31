/**
 * The passwords and keys page.
 *
 * Switching is done many times a day and belongs in a dropdown. This is done a few times a
 * year, usually because something expired, and what matters then is seeing it all at once: one
 * password at the top that covers several sandboxes, and under it the keys that each cover one.
 *
 * The page is given names and dates and never a secret. Every button goes back to the
 * extension, which asks for values in VS Code's own masked box. It loads nothing from anywhere.
 */

import { sandboxLabel } from '@dw-json-manager/core';
import * as vscode from 'vscode';
import type { SecretStorageCredentialStore } from './secret-storage';
import { type Ready, expiryOf, readKey, signInTargets } from './sign-ins';

export type PageAction =
  | 'update-password'
  | 'forget-password'
  | 'add-key'
  | 'set-key'
  | 'forget-key'
  | 'add-sign-in'
  | 'edit-sandbox';

export interface PageRequest {
  action: PageAction;
  username?: string;
  /** `username@hostname`. */
  account?: string;
}

interface PageButton {
  label: string;
  /** Read out in full, since a page of buttons all called "Replace" says nothing. */
  description: string;
  request: PageRequest;
}

interface PageRow {
  title: string;
  detail: string;
  badge?: { text: string; tone: 'quiet' | 'warning' };
  buttons: PageButton[];
}

export interface PageState {
  sections: Array<{
    title: string;
    hint: string;
    button?: PageButton;
    rows: PageRow[];
  }>;
}

/** Describe everything stored, without including any of it. */
export async function pageState(
  session: Ready,
  secrets: SecretStorageCredentialStore,
): Promise<PageState> {
  const passwords = new Map<string, { names: string[]; values: Set<string> }>();
  const keys: PageRow[] = [];
  const empty: PageRow[] = [];

  for (const { sandbox, username, account } of signInTargets(session)) {
    const name = sandboxLabel(sandbox);
    if (username === '') {
      empty.push({
        title: name,
        detail: 'Add a username first',
        buttons: [
          {
            label: 'Edit',
            description: `Edit ${name}`,
            request: { action: 'edit-sandbox', account },
          },
        ],
      });
      continue;
    }

    const key = await readKey(secrets, account);
    if (key !== undefined) {
      const expiry = expiryOf(key);
      keys.push({
        title: name,
        detail: 'Used for uploads and logs instead of your password',
        badge: {
          text: expiry.text,
          tone: expiry.state === 'soon' || expiry.state === 'past' ? 'warning' : 'quiet',
        },
        buttons: [
          {
            label: 'Replace',
            description: `Replace the key for ${name}`,
            request: { action: 'set-key', account },
          },
          {
            label: 'Forget',
            description: `Forget the key for ${name}`,
            request: { action: 'forget-key', account },
          },
        ],
      });
      continue;
    }
    const password = await secrets.get(account);
    if (password === undefined) {
      empty.push({
        title: name,
        detail: "You'll be asked when you switch to it",
        buttons: [
          {
            label: 'Add',
            description: `Add a password or key for ${name}`,
            request: { action: 'add-sign-in', account },
          },
        ],
      });
      continue;
    }
    const entry = passwords.get(username) ?? { names: [], values: new Set<string>() };
    entry.names.push(name);
    entry.values.add(password);
    passwords.set(username, entry);
  }

  return {
    sections: [
      {
        title: 'Passwords',
        hint: 'Your Business Manager password. Change it once for every sandbox that uses it.',
        rows: [...passwords].map(([username, { names, values }]) => ({
          title: username,
          detail: `Used by ${names.length === 1 ? '1 sandbox' : `${names.length} sandboxes`}: ${names.join(', ')}`,
          ...(values.size > 1
            ? { badge: { text: 'Not all the same', tone: 'quiet' as const } }
            : {}),
          buttons: [
            {
              label: 'Update',
              description: `Update the password for ${username}`,
              request: { action: 'update-password' as const, username },
            },
            {
              label: 'Forget',
              description: `Forget the password for ${username}`,
              request: { action: 'forget-password' as const, username },
            },
          ],
        })),
      },
      {
        title: 'Keys',
        hint: 'WebDAV access keys from Business Manager. Each is for one sandbox and lasts a year.',
        button: {
          label: 'Add a key',
          description: 'Add a key',
          request: { action: 'add-key' },
        },
        rows: keys,
      },
      ...(empty.length === 0
        ? []
        : [
            {
              title: 'Nothing saved yet',
              hint: 'Sandboxes with no password or WebDAV key stored here.',
              rows: empty,
            },
          ]),
    ],
  };
}

/** One page, brought to the front when it is already open. */
export class SignInPage {
  private panel: vscode.WebviewPanel | undefined;
  private busy = false;

  constructor(
    private readonly secrets: SecretStorageCredentialStore,
    private readonly current: () => Ready | undefined,
    private readonly run: (request: PageRequest) => Promise<void>,
  ) {}

  show(): void {
    if (this.panel !== undefined) {
      this.panel.reveal();
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      'sfccSandboxSwitcher.signIns',
      'Passwords and Keys',
      vscode.ViewColumn.Active,
      { enableScripts: true, localResourceRoots: [] },
    );
    this.panel = panel;
    panel.onDidDispose(() => {
      this.panel = undefined;
    });
    panel.webview.onDidReceiveMessage((message: unknown) => this.receive(message));
    panel.webview.html = html(nonce());
  }

  /** Redraw after anything changed, here or in another window. */
  async update(): Promise<void> {
    if (this.panel === undefined) {
      return;
    }
    const session = this.current();
    const state = session === undefined ? undefined : await pageState(session, this.secrets);
    // Closed while the keychain was being read.
    void this.panel?.webview.postMessage(state ?? { sections: [] });
  }

  dispose(): void {
    this.panel?.dispose();
  }

  private async receive(message: unknown): Promise<void> {
    if (message === 'ready') {
      await this.update();
      return;
    }
    // Two questions on screen at once would leave one of them answered by accident.
    if (this.busy) {
      return;
    }
    this.busy = true;
    try {
      await this.run(message as PageRequest);
    } finally {
      this.busy = false;
      await this.update();
    }
  }
}

/** Only has to differ each time; nothing from outside is ever put in this page's HTML. */
function nonce(): string {
  return Array.from({ length: 4 }, () => Math.random().toString(36).slice(2)).join('');
}

function html(nonce: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Passwords and Keys</title>
<style nonce="${nonce}">
body { padding: 24px; max-width: 760px; margin: 0 auto; }
h1 { font-size: 1.6em; font-weight: 500; margin: 0 0 4px; }
h2 { font-size: 1.15em; font-weight: 600; margin: 0; }
p { margin: 0; }
.quiet { color: var(--vscode-descriptionForeground); }
section { margin-top: 28px; }
.head { display: flex; flex-wrap: wrap; align-items: end; gap: 8px 16px; margin-bottom: 10px; }
.head div, .what { flex: 1; min-width: 0; }
.box { border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border, var(--vscode-contrastBorder))); border-radius: 6px; }
.row + .row { border-top: 1px solid var(--vscode-widget-border, var(--vscode-panel-border, var(--vscode-contrastBorder))); }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; padding: 10px 14px; }
.head div, .what { flex-basis: 240px; overflow-wrap: anywhere; }
.badge { white-space: nowrap; }
.warning { background: var(--vscode-inputValidation-warningBackground); color: var(--vscode-inputValidation-warningForeground, var(--vscode-foreground)); border: 1px solid var(--vscode-inputValidation-warningBorder); border-radius: 4px; padding: 1px 8px; }
.buttons { display: flex; gap: 14px; }
button { font: inherit; background: none; border: 0; padding: 2px 0; color: var(--vscode-textLink-foreground); cursor: pointer; }
button:hover { color: var(--vscode-textLink-activeForeground); text-decoration: underline; }
button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 3px; }
.head > button { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); border: 1px solid var(--vscode-button-border, transparent); border-radius: 3px; padding: 4px 12px; white-space: nowrap; }
.head > button:hover { background: var(--vscode-button-secondaryHoverBackground); text-decoration: none; }
</style>
</head>
<body>
<h1>Passwords and keys</h1>
<p class="quiet">Kept in your operating system keychain. They are never shown here.</p>
<main id="page"></main>
<script nonce="${nonce}">
const api = acquireVsCodeApi();
const page = document.getElementById('page');
function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}
function button(spec) {
  const element = make('button', '', spec.label);
  element.type = 'button';
  element.title = spec.description;
  element.setAttribute('aria-label', spec.description);
  element.addEventListener('click', () => api.postMessage(spec.request));
  return element;
}
function row(spec) {
  const element = make('div', 'row');
  const what = make('div', 'what');
  what.append(make('div', '', spec.title), make('div', 'quiet', spec.detail));
  element.append(what);
  if (spec.badge) element.append(make('span', 'badge ' + spec.badge.tone, spec.badge.text));
  const buttons = make('div', 'buttons');
  buttons.append(...spec.buttons.map(button));
  element.append(buttons);
  return element;
}
window.addEventListener('message', ({ data }) => {
  const focused = document.activeElement && document.activeElement.getAttribute('aria-label');
  page.replaceChildren(...data.sections.map((section) => {
    const element = make('section');
    const head = make('div', 'head');
    const words = make('div');
    words.append(make('h2', '', section.title), make('p', 'quiet', section.hint));
    head.append(words);
    if (section.button) head.append(button(section.button));
    const box = make('div', 'box');
    box.append(...section.rows.map(row));
    if (!section.rows.length) box.append(make('p', 'row quiet', 'None saved.'));
    element.append(head, box);
    return element;
  }));
  if (!data.sections.length) page.append(make('section', 'quiet', 'Open a project with a dw.json to see its passwords and keys.'));
  if (focused) {
    const again = [...page.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === focused);
    if (again) again.focus();
  }
});
api.postMessage('ready');
</script>
</body>
</html>`;
}
