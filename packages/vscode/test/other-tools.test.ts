/**
 * Working beside the other tools that read `dw.json`.
 *
 * The failure these guard against is silent by nature: the status bar names the new sandbox
 * while another tool is still on the old one. So they assert where a save would really go,
 * using a stand-in for Prophet that keeps its old address the way the real one does.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { activate } from '../src/extension';
import { ProphetUploads } from '../src/prophet';
import { readSession } from '../src/session';
import {
  TestSecretStorage,
  executedCommands,
  prophet,
  registeredCommands,
  resetMock,
  responses,
  setWorkspaceFolder,
  shown,
} from './vscode-mock';
import * as mock from './vscode-mock';

const host = (id: string): string => `${id}.dx.commercecloud.salesforce.com`;
const NO_WAIT = { change: 0, retry: 0, reply: 20, confirm: 1000, begin: 500, gather: 5, quiet: 0, poll: 10, finish: 1000 };
const DEV = host('abcd-001');
const UAT = host('abcd-002');
const QA = host('abcd-003');
const CANARY = 'canary-secret-value';

const directories: string[] = [];
let dir = '';
const dwJson = (): string => path.join(dir, 'dw.json');
const read = (): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(dwJson(), 'utf8')) as Record<string, unknown>;
const personal = (): Array<Record<string, unknown>> =>
  (
    JSON.parse(
      fs.readFileSync(path.join(process.env['DW_JSON_MANAGER_HOME'] as string, 'sandboxes.json'), 'utf8'),
    ) as { sandboxes: Array<Record<string, unknown>> }
  ).sandboxes;

function workspace(file: unknown, sandboxes: unknown[] = []): void {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-tools-'));
  directories.push(dir);
  process.env['DW_JSON_MANAGER_HOME'] = path.join(dir, 'home');
  fs.writeFileSync(dwJson(), JSON.stringify(file, null, 2));
  fs.writeFileSync(path.join(dir, 'sandboxes.json'), JSON.stringify({ sandboxes }, null, 2));
  setWorkspaceFolder(dir);
  prophet.address = () => (read()['hostname'] as string | undefined) ?? '';
}

function memento(): { get: (k: string) => unknown; update: (k: string, v: unknown) => Promise<void> } {
  const values = new Map<string, unknown>();
  return {
    get: (key) => values.get(key),
    update: async (key, value) => {
      values.set(key, value);
    },
  };
}

function start(passwords: Record<string, string> = {}, workspaceState?: unknown): TestSecretStorage {
  const secrets = new TestSecretStorage();
  for (const [account, password] of Object.entries(passwords)) {
    secrets.secrets.set(`dw-json-manager:${account}`, password);
  }
  activate({ secrets, subscriptions: [], workspaceState } as never);
  return secrets;
}

const run = async (id: string): Promise<void> => {
  await registeredCommands.get(`sfccSandboxSwitcher.${id}`)?.();
};

/** Let messages that are deliberately not awaited run to completion. */
const settle = async (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Wait for something to become true, however busy the computer is. What follows checks it. */
async function until(done: () => boolean, ms = 3000): Promise<void> {
  const giveUpAt = Date.now() + ms;
  while (!done() && Date.now() < giveUpAt) {
    await settle(5);
  }
}

async function switchTo(label: string): Promise<void> {
  responses.quickPickAccept.push((items: Array<{ label: string; sandbox?: unknown }>) =>
    items.find((item) => item.sandbox !== undefined && item.label.includes(label)),
  );
  await run('switch');
}

const LIST = [
  { id: 'dev', hostname: DEV, username: 'user' },
  { id: 'uat', hostname: UAT, username: 'user' },
  { id: 'prod-copy', hostname: QA, username: 'user', protected: true },
];
const KEYS = { [`user@${DEV}`]: 'dev-pw', [`user@${UAT}`]: 'uat-pw', [`user@${QA}`]: 'qa-pw' };
const PLAIN = { hostname: DEV, username: 'user', password: 'dev-pw', 'code-version': 'v1' };

beforeEach(() => {
  resetMock();
  registeredCommands.clear();
});

afterAll(() => {
  delete process.env['DW_JSON_MANAGER_HOME'];
  for (const directory of directories) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe('Prophet uploads during a switch', () => {
  beforeEach(() => {
    workspace(PLAIN, LIST);
    prophet.installed = true;
    prophet.uploading = DEV;
    prophet.messages.push('Watching files');
  });

  it('are stopped before dw.json changes, and not started without being asked', async () => {
    start(KEYS);
    await switchTo('uat');

    expect(read()['hostname']).toBe(UAT);
    expect(prophet.stoppedWhile).toEqual([DEV]);
    expect(prophet.uploading).toBeUndefined();
    expect(shown.information.join(' ')).toContain('Prophet uploads are stopped');
    expect(shown.informationActions).toContainEqual(['Start uploading to uat']);
    expect(executedCommands).not.toContain('extension.prophet.command.enable.upload');
  });

  it('say nothing when Prophet was not uploading', async () => {
    prophet.uploading = undefined;
    start(KEYS);
    await switchTo('uat');
    expect(shown.information).toEqual([]);
  });

  it('are left running when the sandbox already in use is chosen again', async () => {
    start(KEYS);
    await switchTo('dev');
    expect(prophet.uploading).toBe(DEV);
    expect(executedCommands).toEqual([]);
  });

  it('do not involve Prophet at all when it is not installed', async () => {
    prophet.installed = false;
    start(KEYS);
    await switchTo('uat');
    expect(executedCommands).toEqual([]);
    expect(shown.information).toEqual([]);
  });

  it('admit it when an older Prophet cannot say whether it was uploading', async () => {
    prophet.reports = false;
    start(KEYS);
    await switchTo('uat');
    expect(shown.information.join(' ')).toContain('If Prophet was uploading');
  });

  it('say what to do when they cannot be stopped', async () => {
    prophet.failsToStop = true;
    start(KEYS);
    await switchTo('uat');
    expect(read()['hostname']).toBe(UAT);
    expect(shown.warnings.join(' ')).toContain('Clean Project/Upload all');
  });

  it('are still offered after a second switch', async () => {
    start(KEYS);
    await switchTo('uat');
    await switchTo('dev');
    expect(shown.informationActions).toEqual([
      ['Start uploading to uat'],
      ['Start uploading to dev'],
    ]);
  });
});

describe('starting Prophet uploads again', () => {
  const point = (hostname: string) => (): void =>
    fs.writeFileSync(dwJson(), JSON.stringify({ ...PLAIN, hostname }));

  beforeEach(() => {
    workspace(PLAIN, LIST);
    prophet.installed = true;
    prophet.uploading = DEV;
    prophet.stale = DEV;
  });

  it('goes to the new sandbox', async () => {
    responses.informationMessage.push('Start uploading to uat');
    await new ProphetUploads(NO_WAIT).during(point(UAT), readSession);
    await until(() => prophet.uploading === UAT);
    expect(prophet.uploading).toBe(UAT);
  });

  it('corrects itself when Prophet had not read the new file yet', async () => {
    prophet.staleStarts = 2;
    responses.informationMessage.push('Start uploading to uat');
    await new ProphetUploads(NO_WAIT).during(point(UAT), readSession);
    await until(() => prophet.uploading === UAT);
    expect(prophet.uploading).toBe(UAT);
  });

  it('gives up stopped, not on the wrong sandbox, when Prophet never follows', async () => {
    prophet.staleStarts = 99;
    responses.informationMessage.push('Start uploading to uat');
    await new ProphetUploads(NO_WAIT).during(point(UAT), readSession);
    await until(() => shown.warnings.length > 0);
    expect(prophet.uploading).toBeUndefined();
    expect(shown.warnings.join(' ')).toContain('still stopped');
  });

  it('refuses when dw.json has moved on since the button was shown', async () => {
    responses.informationMessage.push('Start uploading to uat');
    const uploads = new ProphetUploads({ ...NO_WAIT, change: 10 });
    await uploads.during(point(UAT), readSession);
    point(DEV)();
    await settle(60);
    expect(prophet.uploading).toBeUndefined();
    expect(shown.warnings.join(' ')).toContain('no longer points at uat');
  });

  describe('when Prophet is too busy to say where it started', () => {
    const press = async (): Promise<void> => {
      prophet.busy = true;
      responses.informationMessage.push('Start uploading to uat');
      await new ProphetUploads(NO_WAIT).during(point(UAT), readSession);
    };

    it('keeps asking, and moves it off the old sandbox', async () => {
      prophet.staleStarts = 1;
      prophet.silentAfterStart = 3;
      await press();
      await until(() => prophet.uploading === UAT);
      expect(prophet.startedAt).toHaveLength(2);
      expect(prophet.uploading).toBe(UAT);
    });

    it('does not take the address of an earlier start for an answer', async () => {
      prophet.messages.push('Starting...', `dw.json hostname: '${UAT}'`, 'Watching files');
      const real = prophet.run.bind(prophet);
      const late = jest.spyOn(prophet, 'run').mockImplementation((id) => {
        const before = prophet.messages.length;
        real(id);
        if (id.endsWith('enable.upload') && prophet.startedAt.length === 1) {
          const said = prophet.messages.splice(before);
          setTimeout(() => prophet.messages.push(...said), 40);
        }
      });
      prophet.staleStarts = 1;
      await press();
      await until(() => prophet.uploading === UAT);
      late.mockRestore();
      expect(prophet.startedAt).toHaveLength(2);
      expect(prophet.uploading).toBe(UAT);
    });

    it('stops it when it never says', async () => {
      prophet.silentAfterStart = 999;
      responses.informationMessage.push('Start uploading to uat');
      await new ProphetUploads({ ...NO_WAIT, confirm: 10, reply: 5 }).during(point(UAT), readSession);
      await until(() => shown.warnings.length > 0);
      expect(prophet.uploading).toBeUndefined();
      expect(shown.warnings.join(' ')).toContain('still stopped');
    });
  });

  it('is stopped when it starts again on another sandbox during the first upload', async () => {
    prophet.busy = true;
    responses.informationMessage.push('Start uploading to uat');
    await new ProphetUploads(NO_WAIT).during(point(UAT), readSession);
    await settle(40);
    prophet.staleStarts = 1;
    prophet.run('extension.prophet.command.enable.upload');
    await settle(40);
    expect(prophet.uploading).toBeUndefined();
    expect(shown.warnings.join()).toContain('started on dev and dw.json says uat');
  });

  it('is left alone when dw.json moved there too', async () => {
    prophet.busy = true;
    responses.informationMessage.push('Start uploading to uat');
    await new ProphetUploads(NO_WAIT).during(point(UAT), readSession);
    await settle(40);
    point(DEV)();
    prophet.run('extension.prophet.command.enable.upload');
    await settle(40);
    expect(prophet.uploading).toBe(DEV);
    expect(shown.warnings).toEqual([]);
  });

  describe('after a change', () => {
    const DETAILS = { ...NO_WAIT, change: 150 };
    const version = (codeVersion: string) => (): void =>
      fs.writeFileSync(dwJson(), JSON.stringify({ ...read(), 'code-version': codeVersion }));
    const press = (name = 'dev'): void => {
      responses.informationMessage.push(`Start uploading to ${name}`);
    };

    it('waits until Prophet has read a new code version', async () => {
      press();
      await new ProphetUploads(DETAILS).during(version('v2'), readSession);
      await settle(60);
      expect(prophet.uploading).toBeUndefined();
      await settle(150);
      expect(prophet.uploading).toBe(DEV);
    });

    it('waits after a switch too, so it does not touch the old sandbox first', async () => {
      press('uat');
      await new ProphetUploads(DETAILS).during(point(UAT), readSession);
      await settle(60);
      expect(prophet.startedAt).toEqual([]);
      await settle(150);
      expect(prophet.uploading).toBe(UAT);
    });

    it('waits after going away and back, since Prophet may never have looked', async () => {
      const uploads = new ProphetUploads(DETAILS);
      await uploads.during(point(UAT), readSession);
      press();
      await uploads.during(point(DEV), readSession);
      await settle(60);
      expect(prophet.uploading).toBeUndefined();
      await settle(150);
      expect(prophet.uploading).toBe(DEV);
    });

    it('waits again when a password is typed in meanwhile', async () => {
      const uploads = new ProphetUploads(DETAILS);
      press();
      await uploads.during(version('v2'), readSession);
      await settle(100);
      fs.writeFileSync(dwJson(), JSON.stringify({ ...read(), password: 'other' }));
      await uploads.notice(readSession());
      const typedAt = Date.now();
      await settle(300);
      expect(prophet.startedAt).toHaveLength(1);
      expect((prophet.startedAt[0] ?? 0) - typedAt).toBeGreaterThanOrEqual(140);
    });

    it('waits for a Prophet that cannot say which address it uses', async () => {
      prophet.reports = false;
      mock.state.configuration['extension.prophet.upload.enabled'] = true;
      press('uat');
      await new ProphetUploads(DETAILS).during(point(UAT), readSession);
      await settle(60);
      expect(prophet.startedAt).toEqual([]);
      await settle(150);
      expect(prophet.uploading).toBe(UAT);
    });

    it('starts once when the button was pressed for two changes', async () => {
      const uploads = new ProphetUploads(DETAILS);
      press();
      await uploads.during(version('v2'), readSession);
      press();
      await uploads.during(version('v3'), readSession);
      await settle(300);
      expect(prophet.startedAt).toHaveLength(1);
    });
  });

  describe('during the first upload', () => {
    const cartridgeFile = (name: string): string => {
      const file = path.join(dir, 'app_storefront', 'cartridge', name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'changed');
      return file;
    };
    const change = (file: string): void => {
      const watcher = mock.watchers.find(({ glob }) => glob === '**/cartridge/**');
      watcher?.fire(mock.Uri.file(file));
    };
    const begin = async (): Promise<void> => {
      prophet.busy = true;
      responses.informationMessage.push('Start uploading to uat');
      await new ProphetUploads(NO_WAIT).during(point(UAT), readSession);
      await settle(40);
    };
    const ready = (): boolean => shown.statusMessages.join().includes('Ready: saves now upload');

    it('says to wait, and then that saves count', async () => {
      await begin();
      expect(shown.statusMessages.join()).toContain('Wait before saving');
      expect(ready()).toBe(false);
      prophet.messages.push('Cartridges uploaded successfully', 'Watching files');
      await settle(40);
      expect(ready()).toBe(true);
      expect(shown.warnings).toEqual([]);
    });

    it('names files that changed too early, and nothing else', async () => {
      const before = cartridgeFile('before.js');
      fs.utimesSync(before, new Date(0), new Date(0));
      await begin();
      change(before);
      change(path.dirname(before));
      change(cartridgeFile(path.join('node_modules', 'dependency.js')));
      change(cartridgeFile('Cart.js'));
      prophet.messages.push('Watching files');
      await settle(40);
      expect(shown.warnings).toEqual([
        'Cart.js (app_storefront) changed before Prophet was ready, so it may be missing on uat. Save it again.',
      ]);
      expect(mock.watchers.find(({ glob }) => glob === '**/cartridge/**')?.disposed).toBe(true);
    });

    it('names only a few of many', async () => {
      await begin();
      ['a.js', 'b.js', 'c.js', 'd.js', 'e.js'].forEach((name) => change(cartridgeFile(name)));
      prophet.messages.push('Watching files');
      await settle(40);
      expect(shown.warnings.join()).toContain('c.js (app_storefront) and 2 more changed');
    });

    it('knows that it is ready when saves have pushed the line out of the log', async () => {
      await begin();
      prophet.messages.splice(0, prophet.messages.length, '[U 10:00:00] app/cartridge/a.js');
      await settle(40);
      expect(ready()).toBe(true);
    });

    it('says so when Prophet gives up, but not while it tries again', async () => {
      await begin();
      prophet.messages.push('Error: "app_storefront" timeout', 'Trying to re-upload cartridge "x"');
      await settle(40);
      expect(shown.warnings).toEqual([]);
      prophet.messages.push('Error: timeout');
      await settle(40);
      expect(shown.warnings.join()).toContain('stopped before it had uploaded everything to uat');
      expect(ready()).toBe(false);
    });

    it('goes quiet when uploads are stopped', async () => {
      await begin();
      change(cartridgeFile('Cart.js'));
      prophet.run('disable.upload');
      await settle(40);
      prophet.messages.push('Watching files');
      await settle(40);
      expect(ready()).toBe(false);
      expect(shown.warnings).toEqual([]);
    });
  });

  describe('on the wrong code version', () => {
    it.each([
      ['the active one', 'v1'],
      ['another one', 'v0'],
    ])('is stopped, and said, when it is %s', async (_, used) => {
      prophet.version = () => used;
      fs.writeFileSync(dwJson(), JSON.stringify({ ...PLAIN, 'code-version': 'v2' }));
      const move = (): void =>
        fs.writeFileSync(dwJson(), JSON.stringify({ ...read(), hostname: UAT }));
      responses.informationMessage.push('Start uploading to uat');
      await new ProphetUploads(NO_WAIT).during(move, readSession);
      await settle(50);
      expect(prophet.uploading).toBeUndefined();
      expect(shown.warnings.join()).toContain(`started on code version "${used}"`);
    });

    it('can be tried again from the message', async () => {
      prophet.version = () => (prophet.startedAt.length === 1 ? 'v0' : 'v1');
      responses.informationMessage.push('Start uploading to uat');
      responses.warningMessage.push('Start uploading to uat');
      await new ProphetUploads(NO_WAIT).during(point(UAT), readSession);
      await settle(50);
      expect(prophet.uploading).toBe(UAT);
      expect(shown.warnings).toHaveLength(1);
    });

  });

  describe('when Prophet cannot connect', () => {
    const begin = async (): Promise<void> => {
      prophet.refuses = true;
      responses.informationMessage.push('Start uploading to uat');
      await new ProphetUploads(NO_WAIT).during(point(UAT), readSession);
      await settle(50);
    };
    const ready = (): boolean => shown.statusMessages.join().includes('Ready: saves now upload');

    it('waits while it tries again, and says when saves count after all', async () => {
      await begin();
      expect(shown.warnings).toEqual([]);
      expect(shown.statusMessages.join()).toContain('trying to connect to uat again');
      prophet.messages.push('Connection validated successfully', 'Start uploading cartridges');
      await settle(40);
      expect(ready()).toBe(false);
      prophet.messages.push('Cartridges uploaded successfully', 'Watching files');
      await settle(40);
      expect(ready()).toBe(true);
      expect(shown.warnings).toEqual([]);
    });

    it('says so once it has stopped trying', async () => {
      await begin();
      prophet.messages.push('Unable validate connection!', 'Validation error: fetch failed', 'Error: x');
      await settle(40);
      expect(shown.warnings).toHaveLength(1);
      expect(shown.warnings[0]).toContain('could not connect to uat');
      expect(ready()).toBe(false);
    });

    it.each([
      ['a refused password', 'Please check your credentials (login, password, etc)', 'did not accept'],
      ['a missing code version', 'Please check existence of code version: "undefined"', 'code version on uat'],
    ])('names %s at once', async (_, said, expected) => {
      prophet.refusal = said;
      await begin();
      expect(shown.warnings).toHaveLength(1);
      expect(shown.warnings[0]).toContain(expected);
    });

    it('says the upload is incomplete when it was cut off partway', async () => {
      prophet.busy = true;
      responses.informationMessage.push('Start uploading to uat');
      await new ProphetUploads(NO_WAIT).during(point(UAT), readSession);
      await settle(40);
      prophet.messages.push('Start uploading cartridges');
      await settle(40);
      // Its log is short, so the start is gone by the time it gives up.
      prophet.messages.splice(
        0,
        prophet.messages.length,
        'Trying to re-upload',
        'Unable validate connection!',
        'Validation error: fetch failed',
        'Error: TypeError: fetch failed',
      );
      await settle(40);
      expect(shown.warnings).toHaveLength(1);
      expect(shown.warnings[0]).toContain('stopped before it had uploaded everything to uat');
    });
  });

  describe('that Prophet started by itself', () => {
    const file = (cartridge: string): string => {
      const at = path.join(dir, cartridge, 'cartridge', 'Cart.js');
      fs.mkdirSync(path.dirname(at), { recursive: true });
      fs.writeFileSync(at, 'changed');
      return at;
    };
    const change = (at: string): void =>
      mock.watchers.find(({ glob }) => glob === '**/cartridge/**')?.fire(mock.Uri.file(at));
    const ready = (): number =>
      shown.statusMessages.filter((text) => text.includes('Ready: saves now upload')).length;
    const START = 'extension.prophet.command.enable.upload';
    let uploads: ProphetUploads;

    beforeEach(() => {
      prophet.uploading = undefined;
      prophet.busy = true;
      mock.state.configuration['extension.prophet.upload.enabled'] = true;
      uploads = new ProphetUploads(NO_WAIT);
    });
    afterEach(() => uploads.dispose());

    it('gets the same messages, and names what was saved too early', async () => {
      prophet.active = false;
      void uploads.watch(readSession);
      await settle(30);
      expect(shown.statusMessages).toEqual([]);
      prophet.active = true;
      prophet.run(START);
      await settle(40);
      expect(shown.statusMessages.join()).toContain('Uploading all cartridges to dev. Wait');
      change(file('app_brand'));
      prophet.messages.push('Watching files');
      await settle(40);
      expect(ready()).toBe(1);
      expect(shown.warnings).toEqual([
        'Cart.js (app_brand) changed before Prophet was ready, so it may be missing on dev. Save it again.',
      ]);
    });

    it('leaves out what was saved before it started', async () => {
      void uploads.watch(readSession);
      change(file('app_brand'));
      await settle(60);
      prophet.run(START);
      await settle(40);
      prophet.messages.push('Watching files');
      await settle(40);
      expect(ready()).toBe(1);
      expect(shown.warnings).toEqual([]);
    });

    it('names the sandbox Prophet uses, whatever the status bar says', async () => {
      prophet.address = () => UAT;
      prophet.run(START);
      void uploads.watch(readSession);
      await settle(40);
      expect(shown.statusMessages.join()).toContain('Uploading all cartridges to uat');
    });

    it('is never stopped for its code version', async () => {
      prophet.version = () => 'v0';
      prophet.run(START);
      void uploads.watch(readSession);
      await settle(40);
      expect(prophet.uploading).toBe(DEV);
      expect(shown.warnings).toEqual([]);
    });

    it('is quiet when it was ready already, or is set not to upload', async () => {
      prophet.busy = false;
      prophet.run(START);
      await uploads.watch(readSession);
      mock.state.configuration['extension.prophet.upload.enabled'] = false;
      prophet.messages.length = 0;
      await uploads.watch(readSession);
      expect(shown.statusMessages).toEqual([]);
      expect(mock.watchers.every(({ disposed }) => disposed)).toBe(true);
    });

    it('stops looking when Prophet never starts', async () => {
      const short = new ProphetUploads({ ...NO_WAIT, begin: 30 });
      await short.watch(readSession);
      expect(shown.statusMessages).toEqual([]);
    });

    it('says everything once when the button is pressed as well', async () => {
      void uploads.watch(readSession);
      prophet.run(START);
      await settle(40);
      responses.informationMessage.push('Start uploading to uat');
      await uploads.during(point(UAT), readSession);
      await settle(40);
      prophet.messages.push('Watching files');
      await settle(40);
      expect(ready()).toBe(1);
      expect(shown.statusMessages.join()).toContain('Ready: saves now upload to uat');
    });
  });

  describe('that were started with its own command', () => {
    const START = 'extension.prophet.command.enable.upload';
    const OUTPUT = mock.Uri.parse('output:extension-output-SqrTT.prophet-%231-Prophet%20Uploader');
    let uploads: ProphetUploads;
    const save = (): void => {
      const file = path.join(dir, 'app_brand', 'cartridge', 'Cart.js');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'changed');
      for (const watcher of mock.watchers.filter((w) => w.glob === '**/cartridge/**' && !w.disposed)) {
        watcher.fire(mock.Uri.file(file));
      }
    };
    const ready = (): boolean => shown.statusMessages.join().includes('Ready: saves now upload to dev');
    beforeEach(() => {
      prophet.uploading = undefined;
      prophet.busy = true;
      uploads = new ProphetUploads(NO_WAIT);
      uploads.attend(readSession);
    });
    afterEach(() => uploads.dispose());

    it('get the same messages once a file is saved, which is named', async () => {
      prophet.run(START);
      save();
      await until(() => shown.statusMessages.length > 0);
      expect(shown.statusMessages.join()).toContain('Uploading all cartridges to dev. Wait');
      prophet.messages.push('Watching files');
      await until(() => shown.warnings.length > 0);
      expect(ready()).toBe(true);
      expect(shown.warnings.join()).toContain('Cart.js (app_brand) changed before Prophet was ready');
    });

    it('are noticed from the output too, and a refused sign-in is said once', async () => {
      prophet.refuses = true;
      prophet.refusal = 'Please check your credentials (login, password, etc)';
      prophet.run(START);
      mock.changeDocument(mock.Uri.parse('output:something-else'));
      await settle(40);
      expect(shown.warnings).toEqual([]);
      mock.changeDocument(OUTPUT);
      await until(() => shown.warnings.length > 0);
      expect(shown.warnings[0]).toContain('dev did not accept');
      mock.changeDocument(OUTPUT);
      save();
      await settle(80);
      expect(shown.warnings).toHaveLength(1);
    });

    it('are left alone when saves already count, or nothing is uploading', async () => {
      save();
      await settle(40);
      prophet.busy = false;
      prophet.run(START);
      save();
      await settle(40);
      expect(shown.statusMessages).toEqual([]);
      expect(shown.warnings).toEqual([]);
    });

    it('do not make every save ask Prophet again', async () => {
      const asked = jest.spyOn(mock.lm, 'invokeTool');
      const patient = new ProphetUploads({ ...NO_WAIT, quiet: 60_000 });
      uploads.dispose();
      patient.attend(readSession);
      save();
      await until(() => asked.mock.calls.length > 0);
      await settle(20);
      for (let i = 0; i < 5; i += 1) {
        save();
        await settle(15);
      }
      patient.dispose();
      expect(asked).toHaveBeenCalledTimes(1);
      asked.mockRestore();
    });
  });

  it('confirms first for a protected sandbox', async () => {
    responses.informationMessage.push('Start uploading to prod-copy');
    await new ProphetUploads(NO_WAIT).during(point(QA), readSession);
    await settle();
    expect(shown.warnings.join(' ')).toContain('protected sandbox "prod-copy"');
    expect(prophet.uploading).toBeUndefined();

    prophet.uploading = QA;
    responses.warningMessage.push('Upload');
    responses.informationMessage.push('Start uploading to prod-copy');
    await new ProphetUploads(NO_WAIT).during(point(QA), readSession);
    await settle();
    expect(prophet.uploading).toBe(QA);
  });

  it('stops uploads when something else changes dw.json', async () => {
    const uploads = new ProphetUploads(NO_WAIT);
    await uploads.notice(readSession());
    expect(prophet.uploading).toBe(DEV);

    point(UAT)();
    await uploads.notice(readSession());
    expect(prophet.uploading).toBeUndefined();
    expect(shown.informationActions).toEqual([['Start uploading to uat']]);
  });

  it.each(['username', 'password'])('stops uploads when the %s is changed by hand', async (field) => {
    const uploads = new ProphetUploads(NO_WAIT);
    await uploads.notice(readSession());
    fs.writeFileSync(dwJson(), JSON.stringify({ ...PLAIN, [field]: 'another' }));
    await uploads.notice(readSession());
    expect(prophet.uploading).toBeUndefined();
    expect(shown.informationActions).toEqual([['Start uploading to dev']]);
  });

  it('are offered even when the write fails', async () => {
    const failing = (): void => {
      throw new Error('read-only');
    };
    await expect(new ProphetUploads(NO_WAIT).during(failing, readSession)).rejects.toThrow('read-only');
    expect(shown.informationActions).toEqual([['Start uploading to dev']]);
  });
});

describe('tools on different sandboxes', () => {
  const SPLIT = { ...PLAIN, configs: [{ name: 'uat', active: true, hostname: UAT }] };

  it('names both in the status bar and in one warning', async () => {
    workspace(SPLIT, LIST);
    start(KEYS);
    expect(mock.lastStatusBarItem?.text).toBe('$(warning) abcd-001 ≠ abcd-002');
    expect(shown.warnings.filter((text) => text.includes('different places'))).toHaveLength(1);
    await run('showDiagnostics');
    expect(shown.warnings.filter((text) => text.includes('different places'))).toHaveLength(1);
    expect(shown.outputChannel.join('\n')).not.toContain('abcd-002');
  });

  it('is fixed by choosing either one, including the one already in use', async () => {
    workspace(SPLIT, LIST);
    start(KEYS);
    await switchTo('dev');
    expect(mock.lastStatusBarItem?.text).toBe('$(server) abcd-001 · v1');
    expect((read()['configs'] as Array<Record<string, unknown>>)[0]?.['active']).toBe(false);
  });

  it('shows the sandbox in a file that only has configs, and switches it', async () => {
    workspace(
      {
        configs: [
          { name: 'dev', active: true, hostname: DEV, username: 'user', password: CANARY },
          { name: 'uat', hostname: UAT, username: 'user', password: `${CANARY}-2` },
        ],
      },
      LIST.map(({ id, hostname }) => ({ id, hostname })),
    );
    const secrets = start();
    expect(mock.lastStatusBarItem?.text).toBe('$(server) abcd-001');

    await switchTo('uat');
    expect(read()).toMatchObject({ hostname: UAT, password: `${CANARY}-2` });
    // Nothing was asked, because the file already had it, and nothing was copied elsewhere.
    expect(shown.inputBoxTitles).toEqual([]);
    expect(secrets.secrets.size).toBe(0);
  });
});

describe('what a switch would lose', () => {
  const NAMED = { ...PLAIN, name: 'my dev', 'webdav-hostname': 'cert.dev.example.com' };

  it('is offered a place in the list first', async () => {
    workspace(NAMED, [LIST[1]]);
    start(KEYS);
    responses.warningMessage.push('Save it first');
    responses.inputBox.push('dev');
    responses.quickPickAccept.push(
      (items: Array<{ label: string }>) => items.find((item) => item.label.includes('uat')),
      (items: Array<{ label: string }>) => items.find((item) => item.label.includes('Personal')),
    );
    await run('switch');

    expect(read()['hostname']).toBe(UAT);
    expect(read()).not.toHaveProperty('webdav-hostname');
    expect(personal()[0]).toMatchObject({
      hostname: DEV,
      webdavHostname: 'cert.dev.example.com',
    });
  });

  it('saves the sandbox being replaced, not the one another tool is on', async () => {
    workspace(
      { name: 'old', server: QA, configs: [{ name: 'dev', active: true, hostname: DEV }] },
      [LIST[1]],
    );
    start(KEYS);
    responses.warningMessage.push('Save it first');
    responses.quickPickAccept.push(
      (items: Array<{ label: string }>) => items.find((item) => item.label.includes('uat')),
      (items: Array<{ label: string }>) => items.find((item) => item.label.includes('Personal')),
    );
    await run('switch');
    expect(personal()).toMatchObject([{ id: 'old', hostname: QA }]);
  });

  it('stops the switch when dismissed', async () => {
    workspace(NAMED, [LIST[1]]);
    start(KEYS);
    const before = fs.readFileSync(dwJson(), 'utf8');
    await switchTo('uat');
    expect(fs.readFileSync(dwJson(), 'utf8')).toBe(before);
  });

  it('comes back on the way back', async () => {
    workspace(NAMED, LIST);
    start(KEYS);
    responses.warningMessage.push('Save and switch');
    await switchTo('uat');
    await switchTo('dev');
    expect(read()['webdav-hostname']).toBe('cert.dev.example.com');
  });
});

describe('importing from dw.json', () => {
  const FILE = {
    ...PLAIN,
    configs: [
      { name: 'dev', active: true, hostname: DEV, username: 'user', password: 'dev-pw' },
      { name: 'uat', hostname: UAT, username: 'user', password: CANARY },
      { name: 'Shared QA', hostname: QA, safety: { level: 'NO_DELETE' } },
      { name: 'api only', 'client-id': 'x' },
    ],
  };

  it('is offered once per project', () => {
    workspace(FILE, [LIST[0]]);
    const memory = memento();
    start({}, memory);
    start({}, memory);
    expect(shown.information.filter((text) => text.includes('not in your list yet'))).toEqual([
      'dw.json has 2 sandboxes that are not in your list yet.',
    ]);
  });

  it('adds to the personal list, with passwords only in the keychain', async () => {
    workspace(FILE, [LIST[0]]);
    const secrets = start();
    responses.quickPick.push((items: unknown[]) => items);
    responses.informationMessage.push('Leave them');
    await run('importSandboxes');

    expect(personal()).toEqual([
      { id: 'uat', hostname: UAT, username: 'user' },
      { id: 'Shared-QA', hostname: QA, label: 'Shared QA', protected: true },
    ]);
    expect(secrets.secrets.get(`dw-json-manager:user@${UAT}`)).toBe(CANARY);
    expect(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')).not.toContain('uat');
    expect(fs.readFileSync(dwJson(), 'utf8')).toContain(CANARY);
    expect(JSON.stringify(shown)).not.toContain(CANARY);
  });

  it('removes plaintext copies only when asked, and never the one in use', async () => {
    workspace(FILE);
    start();
    responses.quickPick.push((items: unknown[]) => items);
    responses.informationMessage.push('Remove them');
    await run('importSandboxes');
    const text = fs.readFileSync(dwJson(), 'utf8');
    expect(text).not.toContain(CANARY);
    expect(text.match(/dev-pw/g)).toHaveLength(2);
  });

  it('asks before replacing a different stored password, and keeps it when unsure', async () => {
    workspace(FILE, [LIST[0]]);
    const secrets = start({ [`user@${UAT}`]: 'stored-pw' });
    responses.quickPick.push((items: unknown[]) => items);
    await run('importSandboxes');
    expect(secrets.secrets.get(`dw-json-manager:user@${UAT}`)).toBe('stored-pw');
    // The file still has the only copy of the other one, so removing it is not offered.
    expect(shown.information.join(' ')).not.toContain('plain text');
  });

  it('gives two sandboxes with one name different ids', async () => {
    workspace({ configs: [{ name: 'dev', hostname: UAT }] }, [LIST[0]]);
    start();
    responses.quickPick.push((items: unknown[]) => items);
    await run('importSandboxes');
    expect(personal()[0]).toMatchObject({ id: 'dev-2', label: 'dev' });
  });
});

describe('editing the sandbox in use', () => {
  /** Change one field of a saved sandbox through the Edit command. */
  async function edit(id: string, field: string, ...values: Array<string | undefined>): Promise<void> {
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.startsWith(id)),
    );
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label === field),
    );
    responses.inputBox.push(...values);
    await run('editSandbox');
  }

  it('puts a new code version in dw.json straight away, with uploads stopped first', async () => {
    workspace(PLAIN, LIST);
    prophet.installed = true;
    prophet.uploading = DEV;
    prophet.messages.push('Watching files');
    start(KEYS);
    await edit('dev', 'Code version', 'v2');

    expect(read()).toEqual({ ...PLAIN, 'code-version': 'v2' });
    expect(prophet.uploading).toBeUndefined();
    expect(shown.informationActions).toContainEqual(['Start uploading to dev']);
  });

  it('leaves dw.json alone when another sandbox is edited', async () => {
    workspace(PLAIN, LIST);
    const before = fs.readFileSync(dwJson(), 'utf8');
    start(KEYS);
    await edit('uat', 'Code version', 'v2');
    await edit('uat', 'Address', 'abcd-009');

    expect(fs.readFileSync(dwJson(), 'utf8')).toBe(before);
  });

  it('writes only what was edited, and nothing when it is cleared or is just a name', async () => {
    // v1 was set by hand; the list says v5. Renaming the sandbox must not bring v5 back.
    workspace(PLAIN, [{ ...LIST[0], codeVersion: 'v5' }]);
    const before = fs.readFileSync(dwJson(), 'utf8');
    start(KEYS);
    await edit('dev', 'Label', 'dev box');
    await edit('dev', 'Code version', '');

    expect(fs.readFileSync(dwJson(), 'utf8')).toBe(before);
  });

  it('adds and takes out an upload address', async () => {
    workspace(PLAIN, LIST);
    start(KEYS);
    await edit('dev', 'Upload address', 'cert.example.com');
    expect(read()['webdav-hostname'] ?? read()['webdavHostname']).toBe('cert.example.com');

    await edit('dev', 'Upload address', '');
    expect(read()).toEqual(PLAIN);
  });

  it('keeps the entry in configs the same as the top level', async () => {
    const entry = { name: 'dev', ...PLAIN, active: true };
    workspace({ ...PLAIN, configs: [entry, { name: 'uat', hostname: UAT }] }, LIST);
    start(KEYS);
    await edit('dev', 'Code version', 'v2');

    const configs = read()['configs'] as Array<Record<string, unknown>>;
    expect(read()['code-version']).toBe('v2');
    expect(configs[0]).toEqual({ ...entry, 'code-version': 'v2' });
    expect(configs[1]).toEqual({ name: 'uat', hostname: UAT });
  });

  it('signs in with the password of a new username', async () => {
    workspace(PLAIN, LIST);
    const secrets = start({ ...KEYS, [`other@${DEV}`]: 'other-pw' });
    await edit('dev', 'Username', 'other');

    expect(read()).toEqual({ ...PLAIN, username: 'other', password: 'other-pw' });
    expect(secrets.secrets.get(`dw-json-manager:user@${DEV}`)).toBe('dev-pw');
  });

  it('follows a corrected address', async () => {
    workspace(PLAIN, LIST);
    start({ ...KEYS, [`user@${host('abcd-009')}`]: 'nine-pw' });
    await edit('dev', 'Address', 'abcd-009');

    expect(read()).toEqual({ ...PLAIN, hostname: host('abcd-009'), password: 'nine-pw' });
  });

  it('says dw.json is unchanged when the new password is not given', async () => {
    workspace(PLAIN, LIST);
    const before = fs.readFileSync(dwJson(), 'utf8');
    start(KEYS);
    await edit('dev', 'Username', 'other', undefined);

    expect(fs.readFileSync(dwJson(), 'utf8')).toBe(before);
    expect(shown.warnings.join(' ')).toContain('dw.json still has the old details');
  });

  it('does not ask about a protected sandbox you are already on, but does for a new address', async () => {
    const list = [{ ...LIST[0], protected: true }];
    workspace(PLAIN, list);
    start({ ...KEYS, [`other@${DEV}`]: 'other-pw', [`other@${UAT}`]: 'uat-pw' });
    await edit('dev', 'Code version', 'v2');
    await edit('dev', 'Username', 'other');
    expect(shown.warnings).toEqual([]);
    expect(read()).toMatchObject({ username: 'other', 'code-version': 'v2' });

    responses.warningMessage.push(undefined);
    await edit('dev', 'Address', 'abcd-002');
    expect(shown.warnings.join(' ')).toContain('Switch to the protected sandbox');
    expect(read()['hostname']).toBe(DEV);
  });

  it('keeps the edit and says so when dw.json cannot be written', async () => {
    workspace(PLAIN, LIST);
    start(KEYS);
    fs.chmodSync(dwJson(), 0o444);
    try {
      await edit('dev', 'Code version', 'v2');
    } finally {
      fs.chmodSync(dwJson(), 0o644);
    }
    if (read()['code-version'] === 'v1') {
      expect(shown.errors.join(' ')).toContain('is updated in your list, but dw.json could not be');
    }
    const list = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<Record<string, unknown>>;
    };
    expect(list.sandboxes[0]?.['codeVersion']).toBe('v2');
  });
});
