/**
 * Details that belong to one sandbox: asked for once, saved from a hand edit, or used temporarily.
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

const host = (id: string): string => `${id}.dx.commercecloud.salesforce.com`;
const DEV = host('abcd-001');
const UAT = host('abcd-002');
const FILE = { hostname: DEV, username: 'user', password: 'dev-pw', 'code-version': 'v1' };
const LIST = [
  { id: 'dev', hostname: DEV, username: 'user' },
  { id: 'uat', hostname: UAT, username: 'user' },
];
const VERSIONED = LIST.map((entry) => ({ ...entry, codeVersion: 'v1' }));
const TEMPORARY = 'Use temporarily';

let root = '';
let subscriptions: Array<{ dispose(): void }> = [];
let secrets: TestSecretStorage;
let stored: Map<string, unknown>;

const dwJson = (): string => path.join(root, 'project', 'dw.json');
const read = (): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(dwJson(), 'utf8')) as Record<string, unknown>;
const saved = (id: string, project = false): Record<string, unknown> | undefined =>
  (
    JSON.parse(
      fs.readFileSync(path.join(root, project ? 'project' : 'home', 'sandboxes.json'), 'utf8'),
    ) as { sandboxes: Array<Record<string, string>> }
  ).sandboxes.find((entry) => entry['id'] === id);
const secret = (account: string): string | undefined =>
  secrets.secrets.get(`dw-json-manager:${account}`);
const pause = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function load(): void {
  registeredCommands.clear();
  const workspaceState = {
    get: (key: string) => stored.get(key),
    update: async (key: string, value: unknown) => {
      stored.set(key, JSON.parse(JSON.stringify(value)));
    },
  };
  activate({ secrets, subscriptions, workspaceState } as never);
}

function open(
  list: unknown[],
  { project = false, file = FILE }: { project?: boolean; file?: object } = {},
): void {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-hand-'));
  process.env['DW_JSON_MANAGER_HOME'] = path.join(root, 'home');
  for (const folder of ['home', 'project']) {
    fs.mkdirSync(path.join(root, folder));
  }
  fs.writeFileSync(dwJson(), JSON.stringify(file, null, 2));
  fs.writeFileSync(
    path.join(root, project ? 'project' : 'home', 'sandboxes.json'),
    JSON.stringify({ sandboxes: list }, null, 2),
  );
  setWorkspaceFolder(path.join(root, 'project'));
  secrets = new TestSecretStorage();
  secrets.secrets.set(`dw-json-manager:user@${DEV}`, 'dev-pw');
  secrets.secrets.set(`dw-json-manager:user@${UAT}`, 'uat-pw');
  stored = new Map();
  load();
}

/** Change the file the way an editor would, and let the extension see it. */
async function byHand(changes: Record<string, unknown>, answer?: string): Promise<void> {
  responses.informationMessage.push(answer);
  fs.writeFileSync(dwJson(), JSON.stringify({ ...read(), ...changes }, null, 2));
  mock.focusWindow(true);
  await pause(250);
  responses.informationMessage.length = 0;
}

async function switchTo(label: string): Promise<void> {
  responses.quickPickAccept.push((items: Array<{ label: string; sandbox?: unknown }>) =>
    items.find((item) => item.sandbox !== undefined && item.label.includes(label)),
  );
  await registeredCommands.get('sfccSandboxSwitcher.switch')?.();
  await pause();
}

const pick = (text: string): void => {
  responses.quickPick.push((items: Array<{ label: string }>) =>
    items.find((item) => item.label.includes(text)),
  );
};
const offers = (): string[] => shown.information.filter((text) => text.includes('or use it'));

beforeEach(() => {
  resetMock();
  subscriptions = [];
});

afterEach(() => {
  for (const subscription of subscriptions) {
    subscription.dispose();
  }
  fs.rmSync(root, { recursive: true, force: true });
  delete process.env['DW_JSON_MANAGER_HOME'];
});

describe('a sandbox without a code version', () => {
  it('is asked about once, and the one being left keeps its own', async () => {
    open(LIST);
    responses.inputBox.push(' v2 ');
    await switchTo('uat');
    expect(read()).toMatchObject({ hostname: UAT, 'code-version': 'v2' });
    expect(saved('uat')?.['codeVersion']).toBe('v2');
    expect(saved('dev')?.['codeVersion']).toBe('v1');

    await switchTo('dev');
    expect(read()).toEqual(FILE);
    await switchTo('uat');
    expect(read()['code-version']).toBe('v2');
    expect(shown.inputBoxTitles).toEqual(['Code version for uat']);
    expect(offers()).toEqual([]);
  });

  it('is not switched to when nothing is entered', async () => {
    open(LIST);
    const before = fs.readFileSync(dwJson(), 'utf8');
    responses.inputBox.push('  ');
    await switchTo('uat');
    expect(shown.inputRejections).toEqual(['Enter the code version.']);
    expect(fs.readFileSync(dwJson(), 'utf8')).toBe(before);
    expect(saved('uat')).not.toHaveProperty('codeVersion');
    expect(saved('dev')).not.toHaveProperty('codeVersion');
  });

  it('is not asked about when dw.json has no code version to pass on', async () => {
    const { 'code-version': _none, ...file } = FILE;
    open(LIST, { file });
    await switchTo('uat');
    expect(read()['hostname']).toBe(UAT);
    expect(shown.inputBoxTitles).toEqual([]);
  });

  it('does not put the version of the one being left in a shared list', async () => {
    open(LIST, { project: true });
    responses.inputBox.push('v2');
    await switchTo('uat');
    expect(saved('uat', true)?.['codeVersion']).toBe('v2');
    expect(saved('dev', true)).not.toHaveProperty('codeVersion');
  });
});

describe('a change made by hand', () => {
  it('is saved to the list, and comes back', async () => {
    open(VERSIONED);
    await byHand({ 'code-version': 'v3', 'webdav-hostname': 'cert.example.com' }, 'Save');
    expect(offers()).toHaveLength(1);
    expect(offers()[0]).toContain('The code version and upload address in dw.json changed');
    expect(saved('dev')).toMatchObject({ codeVersion: 'v3', webdavHostname: 'cert.example.com' });

    await switchTo('uat');
    await switchTo('dev');
    expect(read()['code-version']).toBe('v3');
  });

  it('is saved for a sandbox that had no code version', async () => {
    open(LIST);
    await byHand({ 'code-version': 'v3' }, 'Save');
    expect(saved('dev')?.['codeVersion']).toBe('v3');
  });

  it.each([
    ['WebDAV key', `webdav-key:user@${DEV}`, 'dev-pw'],
    ['Business Manager password', `user@${DEV}`, 'typed-secret'],
  ])('asks what a new password is: %s', async (label, account, password) => {
    open(VERSIONED);
    pick(label);
    await byHand({ password: 'typed-secret' }, 'Save');
    expect(secret(account)).toContain('typed-secret');
    expect(secret(`user@${DEV}`)).toBe(password);
    expect(JSON.stringify([shown, saved('dev'), [...stored]])).not.toContain('typed-secret');

    await switchTo('uat');
    await switchTo('dev');
    expect(read()['password']).toBe('typed-secret');
    expect(shown.warnings).toEqual([]);
  });

  it('saves nothing at all when that question is dismissed', async () => {
    open(VERSIONED);
    responses.quickPick.push(undefined);
    await byHand({ password: 'typed-secret', 'code-version': 'v3' }, 'Save');
    expect(saved('dev')?.['codeVersion']).toBe('v1');
    expect(secret(`user@${DEV}`)).toBe('dev-pw');
  });

  it('files a password under a username changed with it', async () => {
    open(VERSIONED);
    pick('Business Manager password');
    await byHand({ username: 'other', password: 'other-pw' }, 'Save');
    expect(saved('dev')?.['username']).toBe('other');
    expect(secret(`other@${DEV}`)).toBe('other-pw');
    expect(secret(`user@${DEV}`)).toBe('dev-pw');
  });

  it('offers to save an address that is not in the list', async () => {
    open(VERSIONED);
    responses.inputBox.push('scratch');
    responses.quickPickAccept.push((items: Array<{ label: string }>) => items[1] ?? items[0]);
    await byHand({ hostname: host('wxyz-009'), 'code-version': 'v9' }, 'Save');
    expect(offers()[0]).toContain('not in your list');
    expect(shown.inputBoxTitles.join()).toContain('Save wxyz-009');
  });

  it('is not asked about when it matches what is saved, or was made by the extension', async () => {
    open(VERSIONED);
    await byHand({ hostname: UAT, password: 'uat-pw' });
    await switchTo('dev');
    responses.quickPick.push((items: Array<{ label: string }>) => items[0]);
    pick('Code version');
    responses.inputBox.push('v5');
    await registeredCommands.get('sfccSandboxSwitcher.editSandbox')?.();
    await pause(250);
    expect(read()['code-version']).toBe('v5');
    expect(offers()).toEqual([]);
  });

  describe('back to the password, for a sandbox that uses a key', () => {
    const KEY = `dw-json-manager:webdav-key:user@${DEV}`;
    const typePassword = async (answer?: string): Promise<void> => {
      open(VERSIONED, { file: { ...FILE, password: 'the-key', 'code-version': 'v3' } });
      secrets.secrets.set(KEY, JSON.stringify({ value: 'the-key' }));
      responses.warningMessage.push(answer);
      await byHand({ password: 'dev-pw' });
    };

    it('says that uploads will fail, and puts the key back', async () => {
      await typePassword('Put the key back');
      expect(shown.warnings.join()).toContain('uses a WebDAV key');
      expect(shown.warnings.join()).not.toMatch(/the-key|dev-pw/);
      expect(read()).toMatchObject({ password: 'the-key', 'code-version': 'v3' });
      expect(shown.warnings).toHaveLength(1);
    });

    it('leaves it when it is meant to be temporary', async () => {
      await typePassword(TEMPORARY);
      expect(read()['password']).toBe('dev-pw');
      await switchTo('uat');
      await switchTo('dev');
      expect(read()['password']).toBe('the-key');
    });
  });

  it('says so when dw.json has moved on before the answer', async () => {
    open(VERSIONED);
    let answer: (choice: string) => void = () => undefined;
    const question = jest.spyOn(mock.window, 'showInformationMessage').mockImplementation(
      async () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await byHand({ 'code-version': 'v3' });
    question.mockRestore();
    await switchTo('uat');
    answer('Save');
    await pause();
    expect(shown.warnings.join()).toContain('dw.json is not on dev any more');
    expect(saved('dev')?.['codeVersion']).toBe('v1');
    expect(saved('uat')?.['codeVersion']).toBe('v1');
  });
});

describe('the address of a saved sandbox typed in by hand', () => {
  it('is switched to with its saved details', async () => {
    open([VERSIONED[0], { ...VERSIONED[1], codeVersion: 'v2' }], {
      file: { ...FILE, 'webdav-hostname': 'cert.example.com' },
    });
    responses.warningMessage.push('Switch without saving'); // dev's upload address
    await byHand({ hostname: UAT }, 'Switch to uat');
    expect(shown.information.join()).toContain('your saved sandbox uat');
    expect(read()).toEqual({ ...FILE, hostname: UAT, password: 'uat-pw', 'code-version': 'v2' });
    expect(secret(`user@${UAT}`)).toBe('uat-pw');
    expect(offers()).toEqual([]);
  });

  it('is left as typed after a no, without mixing up the two passwords', async () => {
    open(LIST);
    secrets.secrets.clear();
    await byHand({ hostname: UAT }, TEMPORARY);
    expect(read()).toEqual({ ...FILE, hostname: UAT });
    // The file had the only copy of what dev signs in with.
    expect(secret(`user@${DEV}`)).toBe('dev-pw');
    expect(saved('dev')?.['codeVersion']).toBe('v1');

    await switchTo('dev');
    expect(read()).toEqual(FILE);
    expect(secret(`user@${UAT}`)).toBeUndefined();
    expect(saved('uat')).not.toHaveProperty('codeVersion');
  });

  it('asks what the previous one signed in with, when only the file knew', async () => {
    open(LIST);
    secrets.secrets.clear();
    pick('WebDAV key');
    await byHand({ hostname: UAT }, TEMPORARY);
    expect(secret(`user@${DEV}`)).toBeUndefined();
    expect(secret(`webdav-key:user@${DEV}`)).toContain('dev-pw');
  });

  it('asks for its code version when it has none', async () => {
    open(LIST);
    responses.inputBox.push('v2');
    await byHand({ hostname: UAT }, 'Switch to uat');
    expect(shown.inputBoxTitles).toEqual(['Code version for uat']);
    expect(read()).toMatchObject({ password: 'uat-pw', 'code-version': 'v2' });
    expect(saved('uat')?.['codeVersion']).toBe('v2');
  });

  it('still confirms a protected one', async () => {
    open([VERSIONED[0], { ...VERSIONED[1], protected: true }]);
    responses.warningMessage.push(undefined);
    await byHand({ hostname: UAT }, 'Switch to uat');
    expect(shown.warnings.join()).toContain('Switch to the protected sandbox');
    expect(read()['password']).toBe('dev-pw');
  });

  it('is saved rather than replaced when a new password was typed in with it', async () => {
    open(VERSIONED);
    pick('WebDAV key');
    await byHand({ hostname: UAT, password: 'typed-secret' }, 'Save');
    expect(secret(`webdav-key:user@${UAT}`)).toContain('typed-secret');
    expect(read()['password']).toBe('typed-secret');
  });
});

describe('a temporary change', () => {
  it('works until the next switch, then the saved details are back', async () => {
    open(VERSIONED);
    const changes = {
      'code-version': 'v9',
      username: 'other',
      password: 'typed-secret',
      'webdav-hostname': 'cert.example.com',
    };
    await byHand(changes, TEMPORARY);
    expect(read()).toMatchObject(changes);
    // Seeing the file again is not a new change.
    mock.focusWindow(true);
    await pause(250);
    expect(offers()).toHaveLength(1);

    await switchTo('uat');
    await switchTo('dev');
    expect(read()).toEqual(FILE);
    expect(shown.warnings).toEqual([]);
    expect(saved('dev')).toEqual(VERSIONED[0]);
    expect(JSON.stringify([...secrets.secrets, ...stored])).not.toContain('typed-secret');
  });

  it('is still temporary after a reload, and a code version is not saved on the way out', async () => {
    open(LIST);
    await byHand({ 'code-version': 'v9' }, TEMPORARY);
    subscriptions.splice(0).forEach((subscription) => subscription.dispose());
    load();
    responses.inputBox.push('v2');
    await switchTo('uat');
    expect(saved('dev')).not.toHaveProperty('codeVersion');
  });

  it('does not follow you to a sandbox that has no username of its own', async () => {
    open([VERSIONED[0], { id: 'uat', hostname: UAT, codeVersion: 'v1' }]);
    await byHand({ username: 'other', password: 'other-pw' }, TEMPORARY);
    await switchTo('uat');
    expect(read()).toMatchObject({ username: 'user', password: 'uat-pw' });
  });

  it('asks nothing about the password when only the username was changed', async () => {
    open(VERSIONED);
    await byHand({ username: 'other' }, TEMPORARY);
    await switchTo('uat');
    expect(read()).toMatchObject({ hostname: UAT, username: 'user', password: 'uat-pw' });
    await switchTo('dev');
    expect(read()).toEqual(FILE);
    expect(secret(`other@${DEV}`)).toBeUndefined();
    expect(shown.warnings).toEqual([]);
  });

  it('files an unsaved password under who signed in before the username was changed', async () => {
    open(VERSIONED);
    secrets.secrets.delete(`dw-json-manager:user@${DEV}`);
    await byHand({ username: 'other' }, TEMPORARY);
    pick('key');
    await switchTo('uat');
    expect([...secrets.secrets.keys()].filter((name) => name.includes('other@'))).toEqual([]);
    await switchTo('dev');
    expect(read()).toEqual(FILE);
  });

  it('is undone by choosing the same sandbox again', async () => {
    open(VERSIONED);
    await byHand({ 'code-version': 'v9', password: 'typed-secret' }, TEMPORARY);
    await switchTo('dev');
    expect(read()).toEqual(FILE);
  });

  it('is asked about again when it is changed again', async () => {
    open(VERSIONED);
    await byHand({ 'code-version': 'v9' }, TEMPORARY);
    await byHand({ 'code-version': 'v10' }, 'Save');
    expect(saved('dev')?.['codeVersion']).toBe('v10');
  });
});
