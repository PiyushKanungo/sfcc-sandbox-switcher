/**
 * Everything reachable without the command palette.
 *
 * Five of the eight commands used to exist only in the palette, which is a fine place for a
 * power user and an invisible one for a developer handed this extension by a colleague. These
 * cover the row overflow menu and the title-bar key, which is how those actions are found now.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { activate } from '../src/extension';
import {
  TestSecretStorage,
  registeredCommands,
  resetMock,
  responses,
  setWorkspaceFolder,
  shown,
} from './vscode-mock';
import * as mock from './vscode-mock';

const USER = 'first.last@example.com';

const DW_JSON = [
  '{',
  '  "hostname": "abcd-001.dx.commercecloud.salesforce.com",',
  `  "username": "${USER}",`,
  '  "password": "placeholder",',
  '  "code-version": "version1"',
  '}',
  '',
].join('\n');

const SANDBOXES = [
  { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com', username: USER },
  { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com', username: USER },
];

const account = (host: string): string =>
  `dw-json-manager:${USER}@${host}.dx.commercecloud.salesforce.com`;

const temporaryDirectories: string[] = [];

function makeWorkspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-actions-'));
  temporaryDirectories.push(dir);
  fs.writeFileSync(path.join(dir, 'dw.json'), DW_JSON);
  fs.writeFileSync(
    path.join(dir, 'sandboxes.json'),
    JSON.stringify({ sandboxes: SANDBOXES }, null, 2),
  );
  setWorkspaceFolder(dir);
  return dir;
}

function activateExtension(): TestSecretStorage {
  const secrets = new TestSecretStorage();
  activate({ secrets, subscriptions: [] } as never);
  return secrets;
}

/** Press the overflow button on the row whose label contains `id`. */
function pressOverflow(id: string): void {
  responses.quickPickItemButton.push((items: Array<{ label: string; buttons?: unknown[] }>) => {
    const item = items.find((entry) => entry.label.includes(id));
    // The second button on the row is the overflow; the first is the pencil.
    return { item, button: item?.buttons?.[1] };
  });
}

/** Choose the action whose label contains `text`. */
function chooseAction(text: string): void {
  responses.quickPick.push((items: Array<{ label: string }>) =>
    items.find((item) => item.label.includes(text)),
  );
}

beforeEach(() => {
  resetMock();
  registeredCommands.clear();
  mock.state.configuration = {};
});

afterAll(() => {
  for (const dir of temporaryDirectories) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('the row overflow menu', () => {
  it('opens Business Manager for that sandbox, not the active one', async () => {
    // The row was clicked, so the action belongs to that row — using the active sandbox
    // instead would open a different instance than the one pointed at.
    makeWorkspace();
    activateExtension();

    pressOverflow('qa');
    chooseAction('Open Business Manager');
    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(shown.openedExternal.join(' ')).toContain('abcd-002');
    expect(shown.openedExternal.join(' ')).not.toContain('abcd-001');
  });

  it('forgets the password for that sandbox only', async () => {
    makeWorkspace();
    const secrets = activateExtension();
    await secrets.store(account('abcd-001'), 'dev-password');
    await secrets.store(account('abcd-002'), 'qa-password');

    pressOverflow('qa');
    chooseAction('Forget stored password');
    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(secrets.secrets.has(account('abcd-002'))).toBe(false);
    expect(secrets.secrets.get(account('abcd-001'))).toBe('dev-password');
  });

  it('says so when there is no password to forget', async () => {
    makeWorkspace();
    activateExtension();

    pressOverflow('qa');
    chooseAction('Forget stored password');
    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(shown.information.join(' ')).toContain('No password is stored');
  });

  it('removes the entry after a confirmation', async () => {
    const dir = makeWorkspace();
    activateExtension();

    pressOverflow('qa');
    chooseAction('Remove from list');
    responses.warningMessage.push('Remove');

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    const list = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<{ id: string }>;
    };
    expect(list.sandboxes.map((entry) => entry.id)).toEqual(['dev']);
  });

  it('removes nothing when the confirmation is declined', async () => {
    const dir = makeWorkspace();
    activateExtension();
    const before = fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8');

    pressOverflow('qa');
    chooseAction('Remove from list');
    responses.warningMessage.push(undefined);

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')).toBe(before);
  });

  it('offers to forget the password of a sandbox it just removed', async () => {
    makeWorkspace();
    const secrets = activateExtension();
    await secrets.store(account('abcd-002'), 'qa-password');

    pressOverflow('qa');
    chooseAction('Remove from list');
    responses.warningMessage.push('Remove');
    responses.informationMessage.push('Forget it');

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(secrets.secrets.has(account('abcd-002'))).toBe(false);
  });

  it('never switches sandbox', async () => {
    // Opening a menu about a sandbox is not the same as choosing to work on it.
    const dir = makeWorkspace();
    activateExtension();
    const before = fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');

    pressOverflow('qa');
    chooseAction('Open Business Manager');
    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toBe(before);
  });

  it('still reaches the edit fields from the pencil', async () => {
    // The overflow must not have displaced the common case.
    const dir = makeWorkspace();
    activateExtension();

    responses.quickPickItemButton.push((items: Array<{ label: string; buttons?: unknown[] }>) => {
      const item = items.find((entry) => entry.label.includes('qa'));
      return { item, button: item?.buttons?.[0] };
    });
    chooseAction('Code version');
    responses.inputBox.push('version9');

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    const list = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<{ id: string; codeVersion?: string }>;
    };
    expect(list.sandboxes.find((entry) => entry.id === 'qa')?.codeVersion).toBe('version9');
  });
});

describe('the title-bar key', () => {
  it('starts a password update without going through the palette', async () => {
    makeWorkspace();
    const secrets = activateExtension();
    await secrets.store(account('abcd-001'), 'expired');

    responses.quickPickTitleButton.push(true);
    // The key opens a chooser first, then the update flow: what changed, then the password.
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Update password')),
    );
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Just one sandbox')),
    );
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('dev')),
    );
    responses.inputBox.push('rotated');

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(secrets.secrets.get(account('abcd-001'))).toBe('rotated');
  });
});

describe('removing behaves the same from either route', () => {
  // These two had drifted: the palette route removed an entry without confirming at all while
  // the row route asked first, and only the row route was covered. The untested one was the
  // one a stranger reaches first, so the tests now hold both to the same behaviour.

  it('the palette route confirms before removing', async () => {
    const dir = makeWorkspace();
    const secrets = activateExtension();
    const before = fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8');

    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('qa')),
    );
    responses.warningMessage.push(undefined); // confirmation declined

    await registeredCommands.get('sfccSandboxSwitcher.removeSandbox')?.();

    expect(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')).toBe(before);
    expect(secrets.secrets.size).toBe(0);
  });

  it('the palette route removes once confirmed', async () => {
    const dir = makeWorkspace();
    activateExtension();

    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('qa')),
    );
    responses.warningMessage.push('Remove');

    await registeredCommands.get('sfccSandboxSwitcher.removeSandbox')?.();

    const list = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<{ id: string }>;
    };
    expect(list.sandboxes.map((entry) => entry.id)).toEqual(['dev']);
  });

  it('the palette route also offers to forget the stored password', async () => {
    makeWorkspace();
    const secrets = activateExtension();
    await secrets.store(account('abcd-002'), 'qa-password');

    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('qa')),
    );
    responses.warningMessage.push('Remove');
    responses.informationMessage.push('Forget it');

    await registeredCommands.get('sfccSandboxSwitcher.removeSandbox')?.();

    expect(secrets.secrets.has(account('abcd-002'))).toBe(false);
  });

  it('keeps the password when the offer is declined', async () => {
    makeWorkspace();
    const secrets = activateExtension();
    await secrets.store(account('abcd-002'), 'qa-password');

    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('qa')),
    );
    responses.warningMessage.push('Remove');
    responses.informationMessage.push('Keep it');

    await registeredCommands.get('sfccSandboxSwitcher.removeSandbox')?.();

    expect(secrets.secrets.get(account('abcd-002'))).toBe('qa-password');
  });

  it('says so when the list is empty', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-empty-'));
    temporaryDirectories.push(dir);
    fs.writeFileSync(path.join(dir, 'dw.json'), DW_JSON);
    setWorkspaceFolder(dir);
    activateExtension();

    await registeredCommands.get('sfccSandboxSwitcher.removeSandbox')?.();

    expect(shown.information.join(' ')).toContain('no sandboxes to remove');
  });
});
