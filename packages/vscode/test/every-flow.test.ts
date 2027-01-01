/**
 * Every command in every state, and long random sessions.
 *
 * The other suites test what each flow is for. These test what must hold whatever somebody does:
 * a command always answers, backing out changes nothing, and `dw.json` never ends up with one
 * sandbox's address and another one's password.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { activate } from '../src/extension';
import {
  TestSecretStorage,
  prophet,
  registeredCommands,
  resetMock,
  responses,
  setWorkspaceFolder,
  shown,
} from './vscode-mock';
import * as mock from './vscode-mock';

const host = (id: string): string => `${id}.dx.commercecloud.salesforce.com`;
const ID = 'sfccSandboxSwitcher';
const pause = (ms = 10): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

let root = '';
let secrets: TestSecretStorage;
let subscriptions: Array<{ dispose(): void }> = [];
const roots: string[] = [];
const at = (name: string): string => path.join(root, name);
const read = (): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(at('dw.json'), 'utf8')) as Record<string, unknown>;

function open(files: Record<string, string>, passwords: Record<string, string> = {}): void {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-every-'));
  roots.push(root);
  process.env['DW_JSON_MANAGER_HOME'] = at('home');
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), text);
  }
  setWorkspaceFolder(root);
  secrets = new TestSecretStorage();
  for (const [account, value] of Object.entries(passwords)) {
    secrets.secrets.set(`dw-json-manager:${account}`, value);
  }
  const stored = new Map<string, unknown>();
  const memento = {
    get: (key: string) => stored.get(key),
    update: async (key: string, value: unknown) => void stored.set(key, value),
  };
  activate({ secrets, subscriptions, globalState: memento, workspaceState: memento } as never);
}

const run = async (command: string): Promise<void> => {
  await registeredCommands.get(`${ID}.${command}`)?.();
  await pause();
};
/** Everything on disk, to tell whether anything changed. */
const disk = (): string[] =>
  ['dw.json', 'sandboxes.json', '.gitignore', 'home/sandboxes.json'].map((name) =>
    fs.existsSync(at(name)) ? fs.readFileSync(at(name), 'utf8') : '',
  );
const said = (): string =>
  [...shown.errors, ...shown.warnings, ...shown.information, ...shown.statusMessages].join('\n');

beforeEach(() => {
  resetMock();
  registeredCommands.clear();
  mock.state.configuration = {};
  subscriptions = [];
});
afterEach(() => subscriptions.forEach((subscription) => subscription.dispose()));
afterAll(() => {
  delete process.env['DW_JSON_MANAGER_HOME'];
  roots.forEach((directory) => fs.rmSync(directory, { recursive: true, force: true }));
});

const DEV = host('abcd-001');
const SECRET = 'SUPERSECRETCANARY';
const FILE = JSON.stringify({ hostname: DEV, username: 'anna', password: SECRET }, null, 2);
const LIST = JSON.stringify({
  sandboxes: [
    { id: 'dev', hostname: DEV },
    { id: 'uat', hostname: host('abcd-002'), protected: true },
  ],
});
const COMMANDS = (
  require('../package.json') as { contributes: { commands: Array<{ command: string }> } }
).contributes.commands.map(({ command }) => command.slice(ID.length + 1));

describe.each<[string, Record<string, string>]>([
  ['an empty folder', {}],
  ['a dw.js', { 'dw.js': 'module.exports = {};' }],
  ['a broken dw.json', { 'dw.json': `{ "password": "${SECRET}", ` }],
  ['an empty dw.json', { 'dw.json': '' }],
  ['a dw.json that is a list', { 'dw.json': '[]' }],
  ['a dw.json without details', { 'dw.json': '{}' }],
  ['no list', { 'dw.json': FILE }],
  ['a broken list', { 'dw.json': FILE, 'sandboxes.json': '{ nope' }],
  ['a normal project', { 'dw.json': FILE, 'sandboxes.json': LIST }],
])('with %s', (_, files) => {
  it.each(COMMANDS)('%s changes nothing when backed out of, and shows no secret', async (command) => {
    open(files);
    const before = disk();
    await run(command);
    expect(disk()).toEqual(before);
    expect(said()).not.toContain(SECRET);
    expect(said()).not.toMatch(/undefined|\[object|Cannot read|is not a function/);
  });
});

describe('when something goes wrong', () => {
  const pick = (text: string): void => {
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes(text)),
    );
  };

  it('says that an entry was skipped, once, and where to look', async () => {
    open({
      'dw.json': FILE,
      'sandboxes.json': JSON.stringify({ sandboxes: [{ id: 'dev', hostname: DEV }, { id: 'x' }] }),
    });
    await run('switch');
    await run('switch');
    expect(shown.warnings.filter((text) => text.includes('entry was skipped'))).toHaveLength(1);
  });

  it('offers to cover dw.json in .gitignore, and keeps what is there', async () => {
    responses.warningMessage.push('Add to .gitignore');
    open({ '.git/HEAD': 'ref: refs/heads/main', '.gitignore': 'node_modules', 'dw.json': FILE });
    await pause(30);
    expect(fs.readFileSync(at('.gitignore'), 'utf8')).toMatch(/^node_modules\n[^]*\ndw\.json\n$/);
  });

  it('removes from the palette only after a yes', async () => {
    open({ 'dw.json': FILE, 'sandboxes.json': LIST });
    pick('uat');
    await run('removeSandbox');
    expect(fs.readFileSync(at('sandboxes.json'), 'utf8')).toContain('"uat"');
    pick('uat');
    responses.warningMessage.push('Remove');
    await run('removeSandbox');
    expect(fs.readFileSync(at('sandboxes.json'), 'utf8')).not.toContain('"uat"');
  });

  it('does not save the username of another sandbox with a new one', async () => {
    open({ 'dw.json': FILE, 'home/sandboxes.json': LIST });
    responses.inputBox.push('abcd-009', 'new', '', '');
    pick('No');
    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('ersonal')),
    );
    pick('ersonal');
    await run('addSandbox');
    const list = fs.readFileSync(at('home/sandboxes.json'), 'utf8');
    expect(list).toContain('abcd-009');
    expect(list).not.toContain('anna');
  });

  it('explains a switch that cannot be written, and keeps the file', async () => {
    open(
      { 'dw.json': FILE, 'sandboxes.json': LIST.replace(',"protected":true', '') },
      { [`anna@${DEV}`]: SECRET, [`anna@${host('abcd-002')}`]: 'uat-pw' },
    );
    fs.chmodSync(at('dw.json'), 0o444);
    try {
      responses.quickPickAccept.push((items: Array<{ label: string; sandbox?: unknown }>) =>
        items.find((item) => item.sandbox !== undefined && item.label.includes('uat')),
      );
      await run('switch');
    } finally {
      fs.chmodSync(at('dw.json'), 0o644);
    }
    // Whoever runs this as an administrator can write it anyway.
    if (fs.readFileSync(at('dw.json'), 'utf8') === FILE) {
      expect(shown.errors.join()).toContain('Could not switch sandbox: dw.json is read-only');
    }
  });
});

/** The same numbers for the same seed, so a failure can be repeated. */
function randomFrom(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * below);
  };
}

describe('a long random session', () => {
  const IDS = ['one', 'two', 'three', 'four'];
  const NAMES = ['ann', 'ben', 'cat', 'dan'];
  const hostOf = (index: number): string => host(`abcd-10${index}`);

  it.each([1, 2, 3, 4, 5, 6])('never mixes two sandboxes (seed %i)', async (seed) => {
    const random = randomFrom(seed);
    prophet.installed = true;
    prophet.address = () => String(read()['hostname']);
    const version = IDS.map(() => 'v1');
    const passwords = Object.fromEntries(
      NAMES.map((name, index) => [`${name}@${hostOf(index)}`, `pw-${index}`]),
    );
    open(
      {
        'dw.json': JSON.stringify({
          hostname: hostOf(0),
          username: 'ann',
          password: 'pw-0',
          'code-version': 'v1',
          cartridge: ['app_a', 'app_b'],
          custom: { keep: true },
        }),
        // Half of them do not say who signs in.
        'sandboxes.json': JSON.stringify({
          sandboxes: IDS.map((id, index) => ({
            id,
            hostname: hostOf(index),
            codeVersion: 'v1',
            ...(index % 2 === 0 ? {} : { username: NAMES[index] }),
          })),
        }),
      },
      passwords,
    );
    let current = 0;
    const known = new Set([0, 1, 3]);

    for (let step = 0; step < 40; step += 1) {
      prophet.uploading = String(read()['hostname']);
      const target = random(IDS.length);
      const action = random(4);
      if (action <= 1) {
        const backsOut = !known.has(target) && random(2) === 0;
        if (!known.has(target)) {
          responses.inputBox.push(backsOut ? undefined : NAMES[target]);
        }
        responses.quickPickAccept.push((items: Array<{ label: string; sandbox?: unknown }>) =>
          items.find((item) => item.sandbox !== undefined && item.label.includes(IDS[target] as string)),
        );
        await run('switch');
        if (!backsOut) {
          current = target;
          known.add(target);
        }
      } else if (action === 2) {
        version[target] = `v${step}`;
        for (const text of [IDS[target] as string, 'Code version']) {
          responses.quickPick.push((items: Array<{ label: string }>) =>
            items.find((item) => item.label.includes(text)),
          );
        }
        responses.inputBox.push(version[target]);
        await run('editSandbox');
      } else {
        // Not the one that forgets a password, after which the next switch has to ask.
        const others = COMMANDS.filter((command) => command !== 'clearCredential');
        await run(others[random(others.length)] as string);
      }
      responses.quickPick.length = 0;
      responses.quickPickAccept.length = 0;
      responses.inputBox.length = 0;

      expect({ step, ...read() }).toEqual({
        step,
        hostname: hostOf(current),
        username: NAMES[current],
        password: `pw-${current}`,
        'code-version': version[current],
        cartridge: ['app_a', 'app_b'],
        custom: { keep: true },
      });
      // Either stopped, or still where the file says.
      expect([undefined, hostOf(current)]).toContain(prophet.uploading);
    }
    expect(shown.errors).toEqual([]);
  });
});
