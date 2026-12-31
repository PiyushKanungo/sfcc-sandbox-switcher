/**
 * Passwords and WebDAV keys.
 *
 * A password is one person's, on every sandbox they use. A key is one person's on one sandbox,
 * and once it exists the sandbox refuses the password for uploads. The failure these guard
 * against is one being written over the other: uploads break, retries lock the account, and
 * Business Manager will not show the key again.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { activate } from '../src/extension';
import type { PageRequest, PageState } from '../src/sign-in-page';
import { expiryOf } from '../src/sign-ins';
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
const OTHER = 'second.person@example.com';
const CANARY = 'SUPERSECRETCANARY4471';

const host = (id: string): string => `${id}.dx.commercecloud.salesforce.com`;
const password = (id: string, user = USER): string => `dw-json-manager:${user}@${host(id)}`;
const key = (id: string, user = USER): string => `dw-json-manager:webdav-key:${user}@${host(id)}`;

const DW_JSON = `{
  "hostname": "${host('abcd-001')}",
  "username": "${USER}",
  "password": "old",
  "code-version": "version1",
  "cartridge": ["app_storefront"]
}
`;

const SANDBOXES = [
  { id: 'dev', hostname: host('abcd-001'), username: USER },
  { id: 'qa', hostname: host('abcd-002'), username: USER },
  { id: 'uat', hostname: host('abcd-003'), username: USER },
  { id: 'partner', hostname: host('efgh-001'), username: OTHER },
];

type Item = { label: string; description?: string; picked?: boolean };
type Row = PageState['sections'][number]['rows'][number];

const directories: string[] = [];
let dir: string;
let secrets: TestSecretStorage;
let memory: Map<string, unknown>;

function start(stored: Record<string, string> = {}, sandboxes: unknown = SANDBOXES): void {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-signins-'));
  directories.push(dir);
  fs.writeFileSync(path.join(dir, 'dw.json'), DW_JSON);
  fs.writeFileSync(path.join(dir, 'sandboxes.json'), JSON.stringify({ sandboxes }));
  setWorkspaceFolder(dir);
  secrets = new TestSecretStorage();
  for (const [name, value] of Object.entries(stored)) {
    secrets.secrets.set(name, value);
  }
  activate({
    secrets,
    subscriptions: [],
    globalState: {
      get: (name: string) => memory.get(name),
      update: async (name: string, value: unknown) => void memory.set(name, value),
    },
  } as never);
}

const run = async (command: string): Promise<void> => {
  await registeredCommands.get(`sfccSandboxSwitcher.${command}`)?.();
};
const dwJson = (): string => fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');
const storedKey = (value: string, savedAt = new Date()): string =>
  JSON.stringify({ value, savedAt: savedAt.toISOString() });
const keyIn = (id: string): string | undefined => {
  const text = secrets.secrets.get(key(id));
  return text === undefined ? undefined : (JSON.parse(text) as { value: string }).value;
};
const daysAgo = (days: number): Date => new Date(Date.now() - days * 24 * 60 * 60 * 1000);

/** Answer the next list with the row containing `text`. */
const choose = (text: string): void => {
  responses.quickPick.push((items: Item[]) => items.find((item) => item.label.includes(text)));
};
/** Press Enter on a tick list without changing it. */
const acceptTicks = (): void => {
  responses.quickPick.push((items: Item[]) => items.filter((item) => item.picked));
};

async function openPage(): Promise<PageState> {
  await run('updatePassword');
  await mock.lastPanel?.say('ready');
  return page();
}
const page = (): PageState => mock.lastPanel?.sent.slice(-1)[0] as PageState;
const section = (title: string): Row[] =>
  page().sections.find((candidate) => candidate.title === title)?.rows ?? [];

/** Press the button with this full description, exactly as the page would. */
async function press(description: string): Promise<void> {
  const requests = page().sections.flatMap((candidate) => [
    ...(candidate.button === undefined ? [] : [candidate.button]),
    ...candidate.rows.flatMap((row) => row.buttons),
  ]);
  const button = requests.find((candidate) => candidate.description === description);
  if (button === undefined) {
    throw new Error(`no button "${description}"`);
  }
  await mock.lastPanel?.say(button.request);
}

const everythingShown = (): string =>
  JSON.stringify([shown, mock.lastPanel?.sent ?? [], mock.lastPanel?.webview.html ?? '']);

beforeEach(() => {
  resetMock();
  registeredCommands.clear();
  memory = new Map();
});

afterAll(() => {
  for (const directory of directories) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe('the page', () => {
  it('puts each sandbox under what it signs in with', async () => {
    start({
      [password('abcd-001')]: 'pw',
      [password('abcd-002')]: 'pw',
      [key('abcd-003')]: storedKey('k'),
    });
    await openPage();

    expect(section('Passwords').map((row) => [row.title, row.detail])).toEqual([
      [USER, 'Used by 2 sandboxes: dev, qa'],
    ]);
    expect(section('Keys').map((row) => row.title)).toEqual(['uat']);
    expect(section('Nothing saved yet').map((row) => row.title)).toEqual(['partner']);
  });

  it('is never given a password or key', async () => {
    start({ [password('abcd-001')]: CANARY, [key('abcd-002')]: storedKey(CANARY) });
    await openPage();
    expect(everythingShown()).not.toContain(CANARY);
  });

  it('is brought forward rather than opened twice', async () => {
    start();
    await openPage();
    const first = mock.lastPanel;
    await run('updatePassword');
    expect(mock.lastPanel).toBe(first);
    expect(first?.revealed).toBe(1);
  });

  it('opens again after being closed', async () => {
    start();
    await openPage();
    const first = mock.lastPanel;
    first?.dispose();
    await openPage();
    expect(mock.lastPanel).not.toBe(first);
  });

  it('ignores a request about a sandbox that is not there', async () => {
    start({ [key('abcd-002')]: storedKey('k') });
    await openPage();
    const request: PageRequest = { action: 'forget-key', account: `${USER}@${host('zzzz-999')}` };
    await mock.lastPanel?.say(request);
    expect(shown.warnings).toEqual([]);
    expect(keyIn('abcd-002')).toBe('k');
  });

  it('loads nothing from outside', async () => {
    start();
    await openPage();
    const html = mock.lastPanel?.webview.html ?? '';
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/https?:/);
  });

  it('includes the sandbox in use when it is not in the list', async () => {
    start({}, [SANDBOXES[1]]);
    await openPage();
    expect(section('Nothing saved yet').map((row) => row.title)).toEqual(['abcd-001', 'qa']);
  });
});

describe('a new password', () => {
  it('reaches every sandbox that uses it, and dw.json', async () => {
    start({
      [password('abcd-001')]: 'old',
      [password('abcd-002')]: 'old',
      [password('efgh-001', OTHER)]: 'theirs',
    });
    await openPage();
    acceptTicks();
    responses.inputBox.push('new');
    await press(`Update the password for ${USER}`);

    expect(secrets.secrets.get(password('abcd-001'))).toBe('new');
    expect(secrets.secrets.get(password('abcd-002'))).toBe('new');
    expect(secrets.secrets.get(password('abcd-003'))).toBe('new');
    expect(secrets.secrets.get(password('efgh-001', OTHER))).toBe('theirs');
    expect(dwJson()).toBe(DW_JSON.replace('"old"', '"new"'));
  });

  it('never reaches a key, nor dw.json when the sandbox in use has one', async () => {
    start({ [key('abcd-001')]: storedKey('k'), [password('abcd-002')]: 'old' });
    await openPage();
    responses.quickPick.push((items: Item[]) => {
      expect(items.map((item) => item.label)).toEqual(['qa', 'uat']);
      return items;
    });
    responses.inputBox.push('new');
    await press(`Update the password for ${USER}`);

    expect(keyIn('abcd-001')).toBe('k');
    expect(secrets.secrets.has(password('abcd-001'))).toBe(false);
    expect(dwJson()).toBe(DW_JSON);
  });

  it('leaves alone the odd one out, which may be a key saved as a password', async () => {
    start({
      [password('abcd-001')]: 'old',
      [password('abcd-002')]: 'maybe-a-key',
      [password('abcd-003')]: 'old',
    });
    await openPage();
    expect(section('Passwords')[0]?.badge?.text).toBe('Not all the same');
    acceptTicks();
    responses.inputBox.push('new');
    await press(`Update the password for ${USER}`);

    expect(secrets.secrets.get(password('abcd-002'))).toBe('maybe-a-key');
    expect(secrets.secrets.get(password('abcd-003'))).toBe('new');
  });

  it('ticks neither of two that differ, since either could be the key', async () => {
    start({ [password('abcd-001')]: 'one', [password('abcd-002')]: 'two' });
    await openPage();
    responses.quickPick.push((items: Item[]) => {
      expect(items.filter((item) => item.picked).map((item) => item.label)).toEqual(['uat']);
      return undefined;
    });
    await press(`Update the password for ${USER}`);
    expect(secrets.secrets.get(password('abcd-001'))).toBe('one');
  });

  it('can be for one sandbox only', async () => {
    start({ [password('abcd-001')]: 'old', [password('abcd-002')]: 'old' });
    await openPage();
    responses.quickPick.push((items: Item[]) => items.filter((item) => item.label === 'qa'));
    responses.inputBox.push('new');
    await press(`Update the password for ${USER}`);
    expect(secrets.secrets.get(password('abcd-002'))).toBe('new');
    expect(secrets.secrets.get(password('abcd-001'))).toBe('old');
    expect(dwJson()).toBe(DW_JSON);
  });

  it('changes nothing when backed out of', async () => {
    start({ [password('abcd-001')]: 'old' });
    await openPage();
    acceptTicks();
    responses.inputBox.push(undefined);
    await press(`Update the password for ${USER}`);
    expect([...secrets.secrets.values()]).toEqual(['old']);
    expect(dwJson()).toBe(DW_JSON);
  });

  it('is never shown', async () => {
    start({ [password('abcd-001')]: 'old' });
    await openPage();
    acceptTicks();
    responses.inputBox.push(CANARY);
    await press(`Update the password for ${USER}`);
    expect(everythingShown()).not.toContain(CANARY);
  });
});

describe('forgetting a password', () => {
  it('clears it everywhere it is used, and keeps keys', async () => {
    start({
      [password('abcd-001')]: 'pw',
      [password('abcd-002')]: 'pw',
      [key('abcd-003')]: storedKey('k'),
      [password('efgh-001', OTHER)]: 'theirs',
    });
    await openPage();
    responses.warningMessage.push('Forget');
    await press(`Forget the password for ${USER}`);

    expect([...secrets.secrets.keys()].sort()).toEqual(
      [key('abcd-003'), password('efgh-001', OTHER)].sort(),
    );
    expect(shown.warnings.join()).toContain('dev, qa');
    expect(shown.informationActions.flat()).toContain('Choose now');
    expect(dwJson()).toBe(DW_JSON);
  });

  it('does nothing unless confirmed', async () => {
    start({ [password('abcd-001')]: 'pw' });
    await openPage();
    responses.warningMessage.push(undefined);
    await press(`Forget the password for ${USER}`);
    expect(secrets.secrets.size).toBe(1);
  });

  it('offers a replacement for the sandbox in use, and puts it in dw.json', async () => {
    start({ [password('abcd-001')]: 'pw' });
    responses.informationMessage.push('Choose now');
    choose('Business Manager password');
    responses.inputBox.push('new');
    await run('clearCredential');
    expect(secrets.secrets.get(password('abcd-001'))).toBe('new');
    expect(dwJson()).toContain('"password": "new"');
  });

  it('does not offer one when another sandbox was cleared', async () => {
    start({ [password('efgh-001', OTHER)]: 'pw' });
    await openPage();
    responses.warningMessage.push('Forget');
    await press(`Forget the password for ${OTHER}`);
    expect(shown.informationActions.flat()).not.toContain('Choose now');
  });

  it('says so when there is nothing to forget', async () => {
    start();
    await run('clearCredential');
    expect(shown.information.join()).toContain('Nothing is stored');
  });
});

describe('a WebDAV key', () => {
  it('is saved for one sandbox and used there at once', async () => {
    start({ [password('abcd-002')]: 'pw' });
    await openPage();
    responses.quickPick.push((items: Item[]) => items.find((item) => item.label === 'dev'));
    responses.inputBox.push('  the-key \n');
    await press('Add a key');

    expect(keyIn('abcd-001')).toBe('the-key');
    expect(dwJson()).toBe(DW_JSON.replace('"old"', '"the-key"'));
    expect(secrets.secrets.get(password('abcd-002'))).toBe('pw');
    expect(section('Keys')[0]?.badge?.text).toMatch(/^Expires by \d+ \w+ \d{4}$/);
  });

  it('refuses something that cannot be a key, without repeating it', async () => {
    start();
    await openPage();
    responses.quickPick.push((items: Item[]) => items[0]);
    responses.inputBox.push(`${CANARY} two words`);
    await press('Add a key');
    expect(shown.inputRejections.join()).toContain('no spaces');
    expect(everythingShown()).not.toContain(CANARY);
    expect(secrets.secrets.size).toBe(0);
  });

  it('can be moved out of the password it was saved as', async () => {
    // Business Manager shows a key once, so this copy may be the only one.
    start({ [password('abcd-001')]: 'pw', [password('abcd-002')]: 'really-a-key' });
    await openPage();
    responses.quickPick.push((items: Item[]) => items.find((item) => item.label === 'qa'));
    choose('already saved as my password');
    await press('Add a key');
    expect(keyIn('abcd-002')).toBe('really-a-key');
    expect(secrets.secrets.has(password('abcd-002'))).toBe(false);
    expect(section('Keys')[0]?.badge?.text).toBe('Expiry date not known');
  });

  it('is replaced without touching the others', async () => {
    start({
      [key('abcd-001')]: storedKey('one', daysAgo(360)),
      [key('abcd-002')]: storedKey('two', daysAgo(10)),
    });
    await openPage();
    expect(section('Keys').map((row) => row.badge?.tone)).toEqual(['warning', 'quiet']);
    responses.inputBox.push('fresh');
    await press('Replace the key for dev');
    expect(keyIn('abcd-001')).toBe('fresh');
    expect(keyIn('abcd-002')).toBe('two');
    expect(section('Keys').map((row) => row.badge?.tone)).toEqual(['quiet', 'quiet']);
  });

  it('is what a switch uses, even with a password saved too', async () => {
    start({ [password('abcd-002')]: 'pw', [key('abcd-002')]: storedKey('the-key') });
    choose('Business Manager password');
    responses.quickPickAccept.push((items: Item[]) => items.find((item) => item.label === 'qa'));
    await run('switch');
    expect(dwJson()).toContain(host('abcd-002'));
    expect(dwJson()).toContain('"password": "the-key"');
  });

  it('is only forgotten once confirmed', async () => {
    start({ [key('abcd-002')]: storedKey('k') });
    await openPage();
    responses.warningMessage.push(undefined);
    await press('Forget the key for qa');
    expect(keyIn('abcd-002')).toBe('k');
    responses.warningMessage.push('Forget');
    await press('Forget the key for qa');
    expect(secrets.secrets.size).toBe(0);
  });

  it('is forgotten along with a removed sandbox', async () => {
    start({ [key('abcd-002')]: storedKey('k') });
    choose('qa');
    responses.warningMessage.push('Remove');
    responses.informationMessage.push('Forget');
    await run('removeSandbox');
    expect(shown.information.join()).toContain('Your key for that sandbox is still');
    expect(secrets.secrets.size).toBe(0);
  });
});

describe('a password or key that is only in dw.json', () => {
  const QA = { [password('abcd-002')]: 'qa-pw' };
  const switchTo = async (label: string): Promise<void> => {
    responses.quickPickAccept.push((items: Item[]) => items.find((item) => item.label.endsWith(label)));
    await run('switch');
  };
  const question = (): string[] => shown.warnings.filter((text) => text.startsWith('Which'));

  it('is saved before a switch writes over it, and comes back', async () => {
    start(QA);
    choose('Business Manager password');
    await switchTo('qa');
    expect(dwJson()).toContain('"password": "qa-pw"');
    expect(secrets.secrets.get(password('abcd-001'))).toBe('old');
    expect(question()).toEqual([]);

    await switchTo('dev');
    expect(dwJson()).toContain('"password": "old"');
  });

  it('is saved as a key when it is one', async () => {
    start(QA);
    choose('A WebDAV key');
    await switchTo('qa');
    expect(keyIn('abcd-001')).toBe('old');
    expect(secrets.secrets.has(password('abcd-001'))).toBe(false);
    expect(dwJson()).toContain('"password": "qa-pw"');
  });

  it('stays in the file, and nothing is switched, when that is not answered', async () => {
    start(QA);
    await switchTo('qa');
    expect(dwJson()).toContain('"password": "old"');
    expect(secrets.secrets.size).toBe(1);
  });

  it('is not asked about when it is the password used on another sandbox', async () => {
    start({ [password('abcd-002')]: 'old' });
    await switchTo('qa');
    expect(dwJson()).toContain(host('abcd-002'));
    expect(secrets.secrets.get(password('abcd-001'))).toBe('old');
  });

  it('is not saved when the switch is called off', async () => {
    start();
    choose('Business Manager password');
    responses.quickPick.push(undefined);
    await switchTo('qa');
    expect(dwJson()).toContain(host('abcd-001'));
    expect(secrets.secrets.size).toBe(0);
  });

  it('is chosen by the developer when something else is saved', async () => {
    start({ ...QA, [password('abcd-001')]: 'other' });
    responses.warningMessage.push(undefined);
    await switchTo('qa');
    expect(dwJson()).toContain('"password": "old"');

    responses.warningMessage.push('The one in dw.json');
    await switchTo('qa');
    expect(question()).toHaveLength(2);
    expect(question().join()).not.toContain('other');
    expect(secrets.secrets.get(password('abcd-001'))).toBe('old');
    expect(dwJson()).toContain('"password": "qa-pw"');
  });

  it('replaces a saved key as a key, since that is what the sandbox accepts', async () => {
    start({ ...QA, [key('abcd-001')]: storedKey('expired') });
    responses.warningMessage.push('The one in dw.json');
    await switchTo('qa');
    expect(keyIn('abcd-001')).toBe('old');
    expect(secrets.secrets.has(password('abcd-001'))).toBe(false);
  });
});

describe('the first switch to a sandbox', () => {
  const switchToQa = async (): Promise<void> => {
    responses.quickPickAccept.push((items: Item[]) => items.find((item) => item.label === 'qa'));
    await run('switch');
  };

  it('offers the password already saved for the same person', async () => {
    start({ [password('abcd-001')]: 'pw' });
    responses.warningMessage.push('The saved one');
    choose('Use my saved password');
    await switchToQa();
    expect(secrets.secrets.get(password('abcd-002'))).toBe('pw');
    expect(dwJson()).toContain('"password": "pw"');
  });

  it('does not offer one when the saved ones disagree', async () => {
    start({ [password('abcd-001')]: 'one', [password('abcd-003')]: 'two' });
    responses.quickPick.push((items: Item[]) => {
      expect(items.map((item) => item.label).join()).not.toContain('saved');
      return undefined;
    });
    await switchToQa();
    expect(dwJson()).toBe(DW_JSON);
  });

  it("does not offer another person's", async () => {
    start({ [password('efgh-001', OTHER)]: 'theirs' });
    choose('Business Manager password');
    responses.quickPick.push((items: Item[]) => {
      expect(items.map((item) => item.label).join()).not.toContain('saved');
      return undefined;
    });
    await switchToQa();
  });

  it('takes a key instead', async () => {
    start();
    choose('Business Manager password');
    choose('A WebDAV key');
    responses.inputBox.push('the-key');
    await switchToQa();
    expect(keyIn('abcd-002')).toBe('the-key');
    expect(secrets.secrets.has(password('abcd-002'))).toBe(false);
    expect(dwJson()).toContain('"password": "the-key"');
  });
});

describe('a key that is running out', () => {
  const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

  it('is mentioned once, by name and date', async () => {
    const stored = { [key('abcd-002')]: storedKey(CANARY, daysAgo(358)) };
    start(stored);
    await settle();
    expect(shown.warnings).toHaveLength(1);
    expect(shown.warnings[0]).toMatch(/qa: expires by \d+ [A-Z][a-z]+ \d{4}\.$/);
    expect(everythingShown()).not.toContain(CANARY);

    start(stored);
    await settle();
    expect(shown.warnings).toHaveLength(1);
  });

  it('is not mentioned while there is plenty of time, or when the date is unknown', async () => {
    start({
      [key('abcd-001')]: storedKey('k', daysAgo(300)),
      [key('abcd-002')]: JSON.stringify({ value: 'k' }),
    });
    await settle();
    expect(shown.warnings).toEqual([]);
  });

  it('counts a year from the day it was saved', () => {
    const saved = { value: 'k', savedAt: new Date(2026, 0, 14) };
    expect(expiryOf(saved, new Date(2026, 5, 1))).toEqual({
      state: 'fine',
      text: 'Expires by 14 Jan 2027',
    });
    expect(expiryOf(saved, new Date(2027, 0, 5)).state).toBe('soon');
    expect(expiryOf(saved, new Date(2027, 0, 15))).toEqual({
      state: 'past',
      text: 'Expired by 14 Jan 2027',
    });
  });
});

describe('several project folders', () => {
  it('stays on the same project while the page has the focus', async () => {
    start({}, [SANDBOXES[0]]);
    const first = dir;
    start({ [password('abcd-002')]: 'pw' }, [SANDBOXES[1]]);
    const folder = (fsPath: string, index: number): never =>
      ({ uri: mock.Uri.file(fsPath), name: String(index), index }) as never;
    const second = folder(dir, 1);
    mock.state.workspaceFolders = [folder(first, 0), second];
    const lookup = jest.spyOn(mock.workspace, 'getWorkspaceFolder').mockReturnValue(second);
    mock.window.activeTextEditor = { document: { uri: mock.Uri.file(path.join(dir, 'a.js')) } };
    try {
      await openPage();
      mock.window.activeTextEditor = undefined;
      await openPage();
      expect(section('Passwords')[0]?.detail).toBe('Used by 1 sandbox: qa');
    } finally {
      mock.window.activeTextEditor = undefined;
      lookup.mockRestore();
    }
  });
});
