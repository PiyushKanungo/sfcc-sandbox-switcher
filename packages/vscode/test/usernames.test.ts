/**
 * Who signs in where, when the list does not say.
 *
 * A team's list leaves usernames out. The one in `dw.json` belongs to the sandbox being left, and
 * signing in to the next one as that person sends the wrong password there.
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
const FILE = { hostname: DEV, username: 'anna', password: 'anna-pw', 'code-version': 'v1' };
const LIST = [
  { id: 'dev', hostname: DEV, codeVersion: 'v1' },
  { id: 'uat', hostname: UAT, codeVersion: 'v1' },
];

let root = '';
let secrets: TestSecretStorage;
let subscriptions: Array<{ dispose(): void }> = [];
const stored = new Map<string, unknown>();
const dwJson = (): string => path.join(root, 'dw.json');
const list = (): string => fs.readFileSync(path.join(root, 'sandboxes.json'), 'utf8');
const read = (): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(dwJson(), 'utf8')) as Record<string, unknown>;
const pause = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const secret = (account: string): string | undefined =>
  secrets.secrets.get(`dw-json-manager:${account}`);

function load(): void {
  registeredCommands.clear();
  const globalState = {
    get: (key: string) => stored.get(key),
    update: async (key: string, value: unknown) => void stored.set(key, value),
  };
  activate({ secrets, subscriptions, globalState } as never);
}

function open(passwords: Record<string, string> = { [`anna@${DEV}`]: 'anna-pw' }): void {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-users-'));
  process.env['DW_JSON_MANAGER_HOME'] = path.join(root, 'home');
  fs.writeFileSync(dwJson(), JSON.stringify(FILE, null, 2));
  fs.writeFileSync(path.join(root, 'sandboxes.json'), JSON.stringify({ sandboxes: LIST }));
  setWorkspaceFolder(root);
  secrets = new TestSecretStorage();
  for (const [account, value] of Object.entries(passwords)) {
    secrets.secrets.set(`dw-json-manager:${account}`, value);
  }
  load();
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
async function editUsername(id: string, value: string): Promise<void> {
  pick(id);
  pick('Username');
  responses.inputBox.push(value);
  await registeredCommands.get('sfccSandboxSwitcher.editSandbox')?.();
  await pause();
}
const askedWho = (): number =>
  shown.inputBoxTitles.filter((title) => title.includes('username for')).length;

beforeEach(() => {
  resetMock();
  stored.clear();
  subscriptions = [];
});
afterEach(() => {
  subscriptions.forEach((subscription) => subscription.dispose());
  fs.rmSync(root, { recursive: true, force: true });
  delete process.env['DW_JSON_MANAGER_HOME'];
});

describe('a sandbox whose list does not say who signs in', () => {
  it('asks once, then remembers both sides, also after a restart', async () => {
    open();
    responses.inputBox.push(' ben ', 'ben-pw');
    pick('Business Manager password');
    await switchTo('uat');
    expect(read()).toMatchObject({ hostname: UAT, username: 'ben', password: 'ben-pw' });
    expect(secret(`ben@${UAT}`)).toBe('ben-pw');
    expect(secret(`anna@${UAT}`)).toBeUndefined();

    load();
    await switchTo('dev');
    expect(read()).toEqual(FILE);
    await switchTo('uat');
    expect(read()).toMatchObject({ username: 'ben', password: 'ben-pw' });
    expect(askedWho()).toBe(1);
    expect(list()).not.toMatch(/anna|ben/);
  });

  it('does not ask somebody who has signed in there before', async () => {
    open({ [`anna@${DEV}`]: 'anna-pw', [`anna@${UAT}`]: 'anna-uat' });
    await switchTo('uat');
    expect(read()).toMatchObject({ username: 'anna', password: 'anna-uat' });
    expect(askedWho()).toBe(0);
  });

  it('changes nothing when the question is closed', async () => {
    open();
    responses.inputBox.push(undefined);
    await switchTo('uat');
    expect(read()).toEqual(FILE);
    expect(stored.get('usernames')).toBeUndefined();
  });

  it('can be corrected, without telling the team', async () => {
    open();
    responses.inputBox.push('typo', 'pw');
    pick('Business Manager password');
    await switchTo('uat');
    pick('uat');
    pick('Username');
    pick('Business Manager password');
    responses.inputBox.push('ben', 'ben-pw');
    await registeredCommands.get('sfccSandboxSwitcher.editSandbox')?.();
    await pause();
    expect(read()).toMatchObject({ hostname: UAT, username: 'ben', password: 'ben-pw' });
    expect(list()).not.toMatch(/typo|ben/);
    expect(stored.get('usernames')).toMatchObject({ [UAT]: 'ben' });
  });

  it('is asked about again once it is cleared', async () => {
    open();
    stored.set('usernames', { [UAT]: 'ben' });
    await editUsername('uat', '');
    expect(stored.get('usernames')).toEqual({});
    responses.inputBox.push(undefined);
    await switchTo('uat');
    expect(askedWho()).toBe(1);
  });

  it('keeps a username typed by hand on this computer', async () => {
    open();
    responses.informationMessage.push('Save');
    fs.writeFileSync(dwJson(), JSON.stringify({ ...FILE, username: 'ben' }));
    mock.focusWindow(true);
    await pause(250);
    expect(stored.get('usernames')).toEqual({ [DEV]: 'ben' });
    expect(list()).not.toContain('ben');
  });

  it('asks before a password is saved on the page for passwords and keys', async () => {
    open();
    const { addSignIn } = await import('../src/sign-in-actions');
    const { signInTargets } = await import('../src/sign-ins');
    const { readSession } = await import('../src/session');
    const { SecretStorageCredentialStore } = await import('../src/secret-storage');
    const { ProphetUploads } = await import('../src/prophet');
    const session = readSession();
    if (session.kind !== 'ready') {
      throw new Error('not ready');
    }
    const target = signInTargets(session)[1];
    expect(target?.assumed).toBe(true);
    responses.inputBox.push('ben', 'ben-pw');
    pick('Business Manager password');
    await addSignIn(target as never, session, {
      secrets: new SecretStorageCredentialStore(secrets as never),
      uploads: new ProphetUploads(),
    });
    expect(secret(`ben@${UAT}`)).toBe('ben-pw');
    expect(secret(`anna@${UAT}`)).toBeUndefined();
    expect(signInTargets(session)[1]?.username).toBe('ben');
  });
});
