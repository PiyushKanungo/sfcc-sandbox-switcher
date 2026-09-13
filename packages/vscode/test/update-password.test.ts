/**
 * Updating the stored password after a rotation.
 *
 * A password belongs to a Business Manager account, not to a sandbox. The flow used to ask
 * which sandbox and then how widely to apply it, which contradicted the thing it offers —
 * "enter it once and apply it to several" followed immediately by "pick one". It now asks the
 * question that actually determines the outcome, and when every sandbox uses the same account
 * there is nothing to ask at all.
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

/** Two sandboxes on one account, one on somebody else's. */
const MIXED = [
  { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com', username: SHARED_USER },
  { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com', username: SHARED_USER },
  { id: 'partner', hostname: 'efgh-003.dx.commercecloud.salesforce.com', username: OTHER_USER },
];

/** Every sandbox on one account — the usual arrangement. */
const ONE_ACCOUNT = [
  { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com', username: SHARED_USER },
  { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com', username: SHARED_USER },
];

const temporaryDirectories: string[] = [];

function makeWorkspace(sandboxes: unknown): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-pw-'));
  temporaryDirectories.push(dir);
  fs.writeFileSync(path.join(dir, 'dw.json'), DW_JSON);
  fs.writeFileSync(path.join(dir, 'sandboxes.json'), JSON.stringify({ sandboxes }, null, 2));
  setWorkspaceFolder(dir);
  return dir;
}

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

/** Choose an account when more than one exists. */
function chooseAccount(username: string): void {
  responses.quickPick.push((items: Array<{ label: string }>) =>
    items.find((item) => item.label === username),
  );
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

describe('when every sandbox uses the same account', () => {
  it('asks for the password and nothing else', async () => {
    // The case the option promises: enter it once, everything on that account gets it.
    makeWorkspace(ONE_ACCOUNT);
    const secrets = activateExtension();
    await secrets.store(account(SHARED_USER, 'abcd-001'), 'expired');
    await secrets.store(account(SHARED_USER, 'abcd-002'), 'expired');

    chooseUpdate();
    responses.inputBox.push('rotated');
    await run();

    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-001'))).toBe('rotated');
    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-002'))).toBe('rotated');
    // No question was asked beyond the password itself.
    expect(responses.quickPick).toHaveLength(0);
  });

  it('says how many it will cover before the password is typed', async () => {
    makeWorkspace(ONE_ACCOUNT);
    activateExtension();

    chooseUpdate();
    responses.inputBox.push('rotated');
    await run();

    expect(shown.inputBoxTitles.join(' ')).toContain(SHARED_USER);
  });

  it('stores one for a sandbox that had none', async () => {
    makeWorkspace(ONE_ACCOUNT);
    const secrets = activateExtension();
    await secrets.store(account(SHARED_USER, 'abcd-001'), 'expired');

    chooseUpdate();
    responses.inputBox.push('rotated');
    await run();

    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-002'))).toBe('rotated');
  });
});

describe('when sandboxes span several accounts', () => {
  it('asks which account changed, not which sandbox', async () => {
    makeWorkspace(MIXED);
    const secrets = activateExtension();
    await secrets.store(account(OTHER_USER, 'efgh-003'), 'someone-elses');

    chooseUpdate();
    responses.quickPick.push((items: Array<{ label: string; description?: string }>) => {
      // The rows are accounts, described by how many sandboxes each covers.
      expect(items.map((item) => item.label).sort()).toEqual([OTHER_USER, SHARED_USER].sort());
      expect(items.find((item) => item.label === SHARED_USER)?.description).toBe('2 sandboxes');
      return items.find((item) => item.label === SHARED_USER);
    });
    responses.inputBox.push('rotated');
    await run();

    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-001'))).toBe('rotated');
    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-002'))).toBe('rotated');
    // Somebody else's credential is not collateral damage.
    expect(secrets.secrets.get(account(OTHER_USER, 'efgh-003'))).toBe('someone-elses');
  });

  it('covers only that account when the other one is chosen', async () => {
    makeWorkspace(MIXED);
    const secrets = activateExtension();
    await secrets.store(account(SHARED_USER, 'abcd-001'), 'expired');

    chooseUpdate();
    chooseAccount(OTHER_USER);
    responses.inputBox.push('rotated');
    await run();

    expect(secrets.secrets.get(account(OTHER_USER, 'efgh-003'))).toBe('rotated');
    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-001'))).toBe('expired');
  });
});

describe('the instance you are currently on', () => {
  it('also gets the new password written into dw.json', async () => {
    // Otherwise the rotation looks like it failed: the keychain is current, but uploads keep
    // using the stale password sitting in dw.json until the next switch.
    const dir = makeWorkspace(ONE_ACCOUNT);
    activateExtension();

    chooseUpdate();
    responses.inputBox.push('rotated');
    await run();

    const written = fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');
    expect(written).toContain('"password": "rotated"');
    // And nothing else moved.
    expect(written).toContain('"cartridge": ["app_storefront"]');
    expect(written).toContain('"code-version": "version1"');
  });

  it('leaves dw.json alone when a different account is updated', async () => {
    const dir = makeWorkspace(MIXED);
    activateExtension();

    chooseUpdate();
    chooseAccount(OTHER_USER);
    responses.inputBox.push('rotated');
    await run();

    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toContain(
      '"password": "expired-password"',
    );
  });
});

describe('nothing is written when the flow is abandoned', () => {
  it('at the password prompt', async () => {
    const dir = makeWorkspace(ONE_ACCOUNT);
    const secrets = activateExtension();
    await secrets.store(account(SHARED_USER, 'abcd-001'), 'expired');
    const before = fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');

    chooseUpdate();
    responses.inputBox.push(undefined);
    await run();

    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-001'))).toBe('expired');
    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toBe(before);
  });

  it('at the account question', async () => {
    const dir = makeWorkspace(MIXED);
    const secrets = activateExtension();
    await secrets.store(account(SHARED_USER, 'abcd-001'), 'expired');
    const before = fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');

    chooseUpdate();
    responses.quickPick.push(undefined);
    await run();

    expect(secrets.secrets.get(account(SHARED_USER, 'abcd-001'))).toBe('expired');
    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toBe(before);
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

    expect(shown.information.join(' ')).toContain('No sandbox has a username');
    expect(secrets.secrets.size).toBe(0);
  });
});

describe('no password is ever echoed', () => {
  it('keeps the value out of every message shown to the user', async () => {
    const CANARY = 'SUPERSECRET-CANARY-4471';
    makeWorkspace(ONE_ACCOUNT);
    activateExtension();

    chooseUpdate();
    responses.inputBox.push(CANARY);
    await run();

    const everythingShown = [
      ...shown.information,
      ...shown.warnings,
      ...shown.errors,
      ...shown.statusMessages,
      ...shown.inputBoxTitles,
    ].join(' ');
    expect(everythingShown).not.toContain(CANARY);
  });
});
