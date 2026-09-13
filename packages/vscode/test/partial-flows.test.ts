/**
 * What survives when a user walks away mid-flow.
 *
 * Every prompt chain here can be abandoned at any step — Escape, a click elsewhere, a closed
 * window. The rule is that nothing is written until the last question is answered, because a
 * half-applied change is not cosmetic in this product: a dw.json holding a new hostname with
 * an old password points uploads at an instance the developer cannot authenticate to, and a
 * stored credential for an abandoned instance is a secret nobody is tracking.
 *
 * So these abandon each flow at each step and assert that nothing at all changed.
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
} from './vscode-mock';
import * as mock from './vscode-mock';

const DW_JSON = [
  '{',
  '  "hostname": "abcd-001.dx.commercecloud.salesforce.com",',
  '  "username": "first.last@example.com",',
  '  "password": "original-password",',
  '  "code-version": "version1",',
  '  "cartridge": ["app_storefront"]',
  '}',
  '',
].join('\n');

const SANDBOXES = [
  {
    id: 'dev',
    hostname: 'abcd-001.dx.commercecloud.salesforce.com',
    username: 'first.last@example.com',
  },
  {
    id: 'qa',
    hostname: 'abcd-002.dx.commercecloud.salesforce.com',
    username: 'first.last@example.com',
  },
];

const ACCOUNT_DEV =
  'dw-json-manager:first.last@example.com@abcd-001.dx.commercecloud.salesforce.com';
const ACCOUNT_QA =
  'dw-json-manager:first.last@example.com@abcd-002.dx.commercecloud.salesforce.com';

const temporaryDirectories: string[] = [];

function makeWorkspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-partial-'));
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

/** Everything that must be identical when a flow is abandoned. */
function snapshot(dir: string, secrets: TestSecretStorage): string {
  return JSON.stringify({
    dwJson: fs.readFileSync(path.join(dir, 'dw.json'), 'utf8'),
    sandboxes: fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8'),
    secrets: [...secrets.secrets.entries()].sort(),
  });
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

describe('abandoning Add Sandbox', () => {
  // One case per prompt in the six-step chain.
  const steps: Array<{ name: string; inputs: Array<string | undefined> }> = [
    { name: 'the address', inputs: [undefined] },
    { name: 'the short name', inputs: ['efgh-009', undefined] },
    { name: 'the label', inputs: ['efgh-009', 'qa2', undefined] },
    { name: 'the username', inputs: ['efgh-009', 'qa2', 'QA two', undefined] },
    { name: 'the code version', inputs: ['efgh-009', 'qa2', 'QA two', 'a@b.com', undefined] },
  ];

  for (const step of steps) {
    it('writes nothing when the user backs out at ' + step.name, async () => {
      const dir = makeWorkspace();
      const secrets = activateExtension();
      const before = snapshot(dir, secrets);

      responses.inputBox.push(...step.inputs);
      await registeredCommands.get('sfccSandboxSwitcher.addSandbox')?.();

      expect(snapshot(dir, secrets)).toBe(before);
    });
  }

  it('writes nothing when the user backs out at the protected question', async () => {
    const dir = makeWorkspace();
    const secrets = activateExtension();
    const before = snapshot(dir, secrets);

    responses.inputBox.push('efgh-009', 'qa2', 'QA two', 'a@b.com', '');
    responses.quickPick.push(undefined);
    await registeredCommands.get('sfccSandboxSwitcher.addSandbox')?.();

    expect(snapshot(dir, secrets)).toBe(before);
  });

  it('writes nothing when the user backs out at the destination question', async () => {
    // The last possible moment: everything answered, nowhere chosen to put it.
    const dir = makeWorkspace();
    const secrets = activateExtension();
    const before = snapshot(dir, secrets);

    responses.inputBox.push('efgh-009', 'qa2', 'QA two', 'a@b.com', '');
    responses.quickPick.push((items: Array<{ label: string }>) => items[0]);
    responses.quickPick.push(undefined);
    await registeredCommands.get('sfccSandboxSwitcher.addSandbox')?.();

    expect(snapshot(dir, secrets)).toBe(before);
  });
});

describe('abandoning a switch', () => {
  it('writes nothing when the picker is dismissed', async () => {
    const dir = makeWorkspace();
    const secrets = activateExtension();
    const before = snapshot(dir, secrets);

    responses.quickPickAccept.push(undefined);
    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(snapshot(dir, secrets)).toBe(before);
  });

  it('stores no password when the password prompt is dismissed', async () => {
    // The important one: a password typed for a switch that never happened would otherwise
    // sit in the keychain against an instance the developer never used.
    const dir = makeWorkspace();
    const secrets = activateExtension();
    const before = snapshot(dir, secrets);

    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('qa')),
    );
    responses.inputBox.push(undefined);

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(snapshot(dir, secrets)).toBe(before);
    expect(secrets.secrets.size).toBe(0);
  });

  it('stores the password only once the switch has been written', async () => {
    const dir = makeWorkspace();
    const secrets = activateExtension();

    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('qa')),
    );
    responses.inputBox.push('new-password');

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toContain('abcd-002');
    expect([...secrets.secrets.keys()]).toEqual([ACCOUNT_QA]);
  });
});

describe('abandoning an edit', () => {
  it('writes nothing when the field value is dismissed', async () => {
    const dir = makeWorkspace();
    const secrets = activateExtension();
    const before = snapshot(dir, secrets);

    responses.quickPick.push((items: Array<{ label: string }>) => items[0]);
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label === 'Code version'),
    );
    responses.inputBox.push(undefined);

    await registeredCommands.get('sfccSandboxSwitcher.editSandbox')?.();

    expect(snapshot(dir, secrets)).toBe(before);
  });
});

describe('abandoning a password update', () => {
  it('writes nothing when the password prompt is dismissed', async () => {
    const dir = makeWorkspace();
    const secrets = activateExtension();
    await secrets.store(ACCOUNT_DEV, 'original-password');
    const before = snapshot(dir, secrets);

    // Chooser, then "the password for <account>", then walk away from the password itself —
    // the last question, and so the only one that writes anything.
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Update password')),
    );
    responses.quickPick.push((items: Array<{ label: string }>) => items[0]);
    responses.inputBox.push(undefined);

    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    expect(snapshot(dir, secrets)).toBe(before);
  });

  it('writes nothing when the sandbox question is dismissed', async () => {
    const dir = makeWorkspace();
    const secrets = activateExtension();
    await secrets.store(ACCOUNT_DEV, 'original-password');
    const before = snapshot(dir, secrets);

    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Update password')),
    );
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Just one sandbox')),
    );
    responses.quickPick.push(undefined);

    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    expect(snapshot(dir, secrets)).toBe(before);
  });

  it('writes nothing when the chooser itself is dismissed', async () => {
    const dir = makeWorkspace();
    const secrets = activateExtension();
    await secrets.store(ACCOUNT_DEV, 'original-password');
    const before = snapshot(dir, secrets);

    responses.quickPick.push(undefined);

    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    expect(snapshot(dir, secrets)).toBe(before);
  });
});

describe('a command that throws says what went wrong', () => {
  it('reports the failure instead of VS Code\u2019s generic command error', async () => {
    // The realistic cause is a dw.json that cannot be written: a locked checkout, or a DLP
    // agent holding the file. Without a boundary the developer gets "Running the contributed
    // command ... failed", which names neither the operation nor the cause.
    const dir = makeWorkspace();
    const secrets = activateExtension();
    await secrets.store(ACCOUNT_DEV, 'original-password');

    // Readable, so the session is ready and the flow runs; not writable, so the patch at the
    // end of it fails — which is the shape of the real problem.
    const dwJson = path.join(dir, 'dw.json');
    fs.chmodSync(dwJson, 0o444);

    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Update password')),
    );
    responses.quickPick.push((items: Array<{ label: string }>) => items[0]);
    responses.inputBox.push('rotated');

    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    expect(mock.shown.errors.join(' ')).toContain('SFCC Sandbox Switcher');
    // And the password itself is never part of that explanation.
    expect(mock.shown.errors.join(' ')).not.toContain('rotated');
    fs.chmodSync(dwJson, 0o644);
  });
});
