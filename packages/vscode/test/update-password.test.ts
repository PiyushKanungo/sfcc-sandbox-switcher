/**
 * Password rotation across several instances.
 *
 * Many SFCC teams use one Business Manager account for every sandbox and have it expire on a
 * fixed cycle, so the realistic alternative to this command is retyping the same password
 * once per instance — or keeping it in a text file to get through the chore, which is the
 * behaviour this extension exists to remove.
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

/** Choose "Update password…" from the chooser the command now opens with. */
function chooseUpdate(): void {
  responses.quickPick.push((items: Array<{ label: string }>) =>
    items.find((item) => item.label.includes('Update password')),
  );
}

/** Pick the sandbox by id, then the scope option whose label contains `scope`. */
function drive(sandboxId: string, password: string, scope?: string): void {
  chooseUpdate();
  responses.quickPick.push((items: Array<{ description?: string; label: string }>) =>
    items.find((item) => item.label.includes(sandboxId)),
  );
  responses.inputBox.push(password);
  if (scope !== undefined) {
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes(scope)),
    );
  }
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

describe('updating one sandbox', () => {
  it('changes only the chosen instance', async () => {
    makeWorkspace(SANDBOXES);
    const secrets = activateExtension();
    await secrets.store(account(SHARED_USER, 'abcd-001'), 'expired-password');
    await secrets.store(account(SHARED_USER, 'abcd-002'), 'expired-password');

    drive('qa', 'rotated', 'Just this sandbox');
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-002'))).toBe('rotated');
    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-001'))).toBe('expired-password');
  });
});

describe('updating every sandbox on one account', () => {
  it('rotates them together but leaves other accounts alone', async () => {
    // The case this command exists for: one Business Manager login, several instances,
    // a password that expires on a schedule.
    makeWorkspace(SANDBOXES);
    const secrets = activateExtension();
    await secrets.store(account(SHARED_USER, 'abcd-001'), 'expired-password');
    await secrets.store(account(SHARED_USER, 'abcd-002'), 'expired-password');
    await secrets.store(account(OTHER_USER, 'efgh-003'), 'someone-elses-password');

    drive('qa', 'rotated', `Every sandbox using ${SHARED_USER}`);
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-001'))).toBe('rotated');
    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-002'))).toBe('rotated');
    // Somebody else's credential is not collateral damage.
    expect(secrets.secrets.get(account(OTHER_USER, 'efgh-003'))).toBe('someone-elses-password');
  });

  it('stores a credential for an instance that had none', async () => {
    makeWorkspace(SANDBOXES);
    const secrets = activateExtension();
    await secrets.store(account(SHARED_USER, 'abcd-001'), 'expired-password');

    drive('dev', 'rotated', `Every sandbox using ${SHARED_USER}`);
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-002'))).toBe('rotated');
  });
});

describe('the instance you are currently on', () => {
  it('also gets the new password written into dw.json', async () => {
    // Otherwise the rotation looks like it failed: the keychain is current, but uploads keep
    // using the stale password sitting in dw.json until the next switch.
    const dir = makeWorkspace(SANDBOXES);
    const secrets = activateExtension();
    await secrets.store(account(SHARED_USER, 'abcd-001'), 'expired-password');

    drive('dev', 'rotated', 'Just this sandbox');
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    const written = fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');
    expect(written).toContain('"password": "rotated"');
    // And nothing else moved.
    expect(written).toContain('"cartridge": ["app_storefront"]');
    expect(written).toContain('"code-version": "version1"');
  });

  it('leaves dw.json alone when a different instance is updated', async () => {
    const dir = makeWorkspace(SANDBOXES);
    const secrets = activateExtension();
    await secrets.store(account(SHARED_USER, 'abcd-002'), 'expired-password');

    drive('qa', 'rotated', 'Just this sandbox');
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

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
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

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

    drive('dev', CANARY, 'Just this sandbox');
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    const everythingShown = [
      ...mock.shown.information,
      ...mock.shown.warnings,
      ...mock.shown.errors,
      ...mock.shown.statusMessages,
    ].join(' ');
    expect(everythingShown).not.toContain(CANARY);
  });
});
