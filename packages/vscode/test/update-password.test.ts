/**
 * Password rotation across several instances.
 *
 * Many SFCC teams use one Business Manager account for every sandbox and have it expire on a
 * fixed cycle, so the realistic alternative to this command is retyping the same password
 * once per instance — or keeping it in a text file to get through the chore, which is the
 * behaviour this extension exists to remove.
 *
 * The flow asks what changed rather than which sandbox to start from, so the tests are written
 * the same way: pick an account, or pick the sandbox row and then the instance.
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

const SHARED_USER = 'first.last@example.com';
const OTHER_USER = 'second.person@example.com';

const DW_JSON = [
  '{',
  '  "hostname": "abcd-001.dx.commercecloud.salesforce.com",',
  `  "username": "${SHARED_USER}",`,
  '  "password": "expired-password",',
  '  "code-version": "version1",',
  '  "cartridge": ["app_storefront"]',
  '}',
  '',
].join('\n');

const account = (username: string, host: string): string =>
  `dw-json-manager:${username}@${host}.dx.commercecloud.salesforce.com`;

const temporaryDirectories: string[] = [];

function makeWorkspace(sandboxes: unknown): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-pw-'));
  temporaryDirectories.push(dir);
  fs.writeFileSync(path.join(dir, 'dw.json'), DW_JSON);
  fs.writeFileSync(path.join(dir, 'sandboxes.json'), JSON.stringify({ sandboxes }, null, 2));
  setWorkspaceFolder(dir);
  return dir;
}

/** Three sandboxes: two on the shared account, one on somebody else's. */
const SANDBOXES = [
  { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com', username: SHARED_USER },
  { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com', username: SHARED_USER },
  { id: 'other', hostname: 'efgh-003.dx.commercecloud.salesforce.com', username: OTHER_USER },
];

function activateExtension(): TestSecretStorage {
  const secrets = new TestSecretStorage();
  activate({ secrets, subscriptions: [] } as never);
  return secrets;
}

/** Choose "Update password…" from the chooser the command opens with. */
function chooseUpdate(): void {
  responses.quickPick.push((items: Array<{ label: string }>) =>
    items.find((item) => item.label.includes('Update password')),
  );
}

/** Answer "what changed?" with the account row for `username`, then type the password. */
function driveAccount(username: string, password: string): void {
  chooseUpdate();
  responses.quickPick.push((items: Array<{ label: string }>) =>
    items.find((item) => item.label.includes(username)),
  );
  responses.inputBox.push(password);
}

/** Answer "what changed?" with "Just one sandbox…", pick `sandboxId`, then type the password. */
function driveSandbox(sandboxId: string, password: string): void {
  chooseUpdate();
  responses.quickPick.push((items: Array<{ label: string }>) =>
    items.find((item) => item.label.includes('Just one sandbox')),
  );
  responses.quickPick.push((items: Array<{ label: string }>) =>
    items.find((item) => item.label.includes(sandboxId)),
  );
  responses.inputBox.push(password);
}

const run = async (): Promise<void> => {
  await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();
};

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

describe('updating an account', () => {
  it('rotates every sandbox on it but leaves other accounts alone', async () => {
    // The case this command exists for: one Business Manager login, several instances,
    // a password that expires on a schedule.
    makeWorkspace(SANDBOXES);
    const secrets = activateExtension();
    await secrets.store(account(SHARED_USER, 'abcd-001'), 'expired-password');
    await secrets.store(account(SHARED_USER, 'abcd-002'), 'expired-password');
    await secrets.store(account(OTHER_USER, 'efgh-003'), 'someone-elses-password');

    driveAccount(SHARED_USER, 'rotated');
    await run();

    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-001'))).toBe('rotated');
    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-002'))).toBe('rotated');
    // Somebody else's credential is not collateral damage.
    expect(secrets.secrets.get(account(OTHER_USER, 'efgh-003'))).toBe('someone-elses-password');
  });

  it('stores a credential for an instance that had none', async () => {
    makeWorkspace(SANDBOXES);
    const secrets = activateExtension();
    await secrets.store(account(SHARED_USER, 'abcd-001'), 'expired-password');

    driveAccount(SHARED_USER, 'rotated');
    await run();

    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-002'))).toBe('rotated');
  });

  it('takes two questions to rotate a shared account', async () => {
    // The common case, and the reason the flow asks what changed rather than where to start:
    // the account row, then the password.
    makeWorkspace(SANDBOXES);
    activateExtension();

    driveAccount(SHARED_USER, 'rotated');
    await run();

    // Everything queued was consumed, and nothing more was asked for.
    expect(responses.quickPick).toHaveLength(0);
    expect(responses.inputBox).toHaveLength(0);
  });
});

describe('updating one sandbox', () => {
  it('changes only the chosen instance', async () => {
    // Sandboxes whose passwords have diverged are why this option survives; it is simply no
    // longer the compulsory first step.
    makeWorkspace(SANDBOXES);
    const secrets = activateExtension();
    await secrets.store(account(SHARED_USER, 'abcd-001'), 'expired-password');
    await secrets.store(account(SHARED_USER, 'abcd-002'), 'expired-password');

    driveSandbox('qa', 'rotated');
    await run();

    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-002'))).toBe('rotated');
    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-001'))).toBe('expired-password');
  });
});

describe('one sandbox in the whole list', () => {
  it('goes straight to the password, because both answers would mean the same thing', async () => {
    makeWorkspace([SANDBOXES[0]]);
    const secrets = activateExtension();

    chooseUpdate();
    responses.inputBox.push('rotated');
    await run();

    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-001'))).toBe('rotated');
  });
});

describe('the instance you are currently on', () => {
  it('also gets the new password written into dw.json', async () => {
    // Otherwise the rotation looks like it failed: the keychain is current, but uploads keep
    // using the stale password sitting in dw.json until the next switch.
    const dir = makeWorkspace(SANDBOXES);
    const secrets = activateExtension();
    await secrets.store(account(SHARED_USER, 'abcd-001'), 'expired-password');

    driveSandbox('dev', 'rotated');
    await run();

    const written = fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');
    expect(written).toContain('"password": "rotated"');
    // And nothing else moved.
    expect(written).toContain('"cartridge": ["app_storefront"]');
    expect(written).toContain('"code-version": "version1"');
  });

  it('is covered when its account is rotated as a whole', async () => {
    const dir = makeWorkspace(SANDBOXES);
    const secrets = activateExtension();
    await secrets.store(account(SHARED_USER, 'abcd-001'), 'expired-password');

    driveAccount(SHARED_USER, 'rotated');
    await run();

    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toContain('"password": "rotated"');
  });

  it('leaves dw.json alone when a different instance is updated', async () => {
    const dir = makeWorkspace(SANDBOXES);
    const secrets = activateExtension();
    await secrets.store(account(SHARED_USER, 'abcd-002'), 'expired-password');

    driveSandbox('qa', 'rotated');
    await run();

    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toContain(
      '"password": "expired-password"',
    );
  });
});

describe('when there is nothing to update', () => {
  it('says so rather than showing an empty picker', async () => {
    makeWorkspace([{ id: 'nameless', hostname: 'abcd-009.dx.commercecloud.salesforce.com' }]);
    const secrets = activateExtension();

    // dw.json supplies a username, so this entry is still updatable — remove that too.
    fs.writeFileSync(
      path.join(mock.state.workspaceFolders![0]!.uri.fsPath, 'dw.json'),
      '{\n  "hostname": "abcd-009.dx.commercecloud.salesforce.com"\n}\n',
    );

    chooseUpdate();
    await run();

    expect(mock.shown.information.join(' ')).toContain('No sandbox has a username');
    expect(secrets.secrets.size).toBe(0);
  });
});

describe('no password is ever echoed', () => {
  it('keeps the value out of every message shown to the user', async () => {
    const CANARY = 'SUPERSECRET-CANARY-4471';
    makeWorkspace(SANDBOXES);
    const secrets = activateExtension();
    await secrets.store(account(SHARED_USER, 'abcd-001'), 'expired-password');

    driveAccount(SHARED_USER, CANARY);
    await run();

    const everythingShown = [
      ...mock.shown.information,
      ...mock.shown.warnings,
      ...mock.shown.errors,
      ...mock.shown.statusMessages,
    ].join(' ');
    expect(everythingShown).not.toContain(CANARY);
  });
});
