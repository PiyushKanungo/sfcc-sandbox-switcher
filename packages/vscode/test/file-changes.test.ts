/**
 * The status bar corrects itself when the workspace watcher says nothing.
 *
 * No test here fires the workspace watcher: that it can miss a change is the point.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { activate } from '../src/extension';
import { CHECK_EVERY_MS } from '../src/file-changes';
import * as mock from './vscode-mock';

const host = (id: string): string => `${id}.dx.commercecloud.salesforce.com`;

let root: string;
let project: string;
let listFile: string;
let subscriptions: Array<{ dispose(): void }>;

const writeTarget = (id: string): void =>
  fs.writeFileSync(
    path.join(project, 'dw.json'),
    JSON.stringify({ hostname: host(id), username: 'first.last@example.com' }),
  );

const writeList = (file: string, ...ids: string[]): void =>
  fs.writeFileSync(
    file,
    JSON.stringify({ sandboxes: ids.map((id) => ({ id, hostname: host(id) })) }),
  );

const text = (): string => mock.lastStatusBarItem?.text ?? '';
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Longer than the debounce, and far shorter than the regular check. */
const SOON = 400;

const listWatchers = (): typeof mock.watchers =>
  mock.watchers.filter((watcher) => typeof watcher.glob !== 'string');

beforeEach(() => {
  mock.resetMock();
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-changes-'));
  project = path.join(root, 'project');
  listFile = path.join(root, 'elsewhere', 'my-list.json');
  fs.mkdirSync(project);
  fs.mkdirSync(path.dirname(listFile));
  writeTarget('abcd-002');
  writeList(listFile, 'abcd-001');
  mock.setWorkspaceFolder(project);
  mock.state.configuration['sfccSandboxSwitcher.sandboxListPath'] = listFile;

  subscriptions = [];
  activate({ secrets: new mock.TestSecretStorage(), subscriptions } as never);
});

afterEach(() => {
  for (const subscription of subscriptions) {
    subscription.dispose();
  }
  fs.rmSync(root, { recursive: true, force: true });
});

it('watches a personal list kept outside the project', async () => {
  expect(text()).toContain('$(question)');
  const [watcher] = listWatchers();
  expect(watcher?.glob).toMatchObject({
    baseUri: { fsPath: path.dirname(listFile) },
    pattern: 'my-list.json',
  });

  writeList(listFile, 'abcd-001', 'abcd-002');
  watcher?.fire();
  await pause(SOON);

  expect(text()).not.toContain('$(question)');
});

it('moves the watcher when the list is kept somewhere else', async () => {
  const moved = path.join(root, 'elsewhere', 'moved.json');
  writeList(moved, 'abcd-002');
  mock.state.configuration['sfccSandboxSwitcher.sandboxListPath'] = moved;
  mock.focusWindow(true);
  await pause(SOON);

  expect(listWatchers().map((watcher) => watcher.disposed)).toEqual([true, false]);
  expect(text()).not.toContain('$(question)');
});

it('reads the files again when the window gets the focus, not when it loses it', async () => {
  writeTarget('abcd-001');

  mock.focusWindow(false);
  await pause(SOON);
  expect(text()).toContain('abcd-002');

  mock.focusWindow(true);
  await pause(SOON);
  expect(text()).toContain('abcd-001');
});

it('finds a change nothing reported', async () => {
  // Past the first check, so this is found as a change rather than by the first look.
  await pause(CHECK_EVERY_MS + SOON);
  expect(text()).toContain('abcd-002');

  writeTarget('abcd-001');
  await pause(CHECK_EVERY_MS + SOON);
  expect(text()).toContain('abcd-001');
}, 15_000);

it('stops checking when the extension is unloaded', async () => {
  for (const subscription of subscriptions.splice(0)) {
    subscription.dispose();
  }
  writeTarget('abcd-001');
  await pause(CHECK_EVERY_MS + SOON);

  expect(text()).toContain('abcd-002');
  expect(listWatchers().every((watcher) => watcher.disposed)).toBe(true);
}, 15_000);
