/**
 * Forgetting stored passwords after a rotation.
 *
 * The blunt counterpart to updating them. Updating writes whatever the developer typed to
 * several accounts at once, which is less work and can be wrong — a typo becomes several
 * instances that silently fail to upload with nothing pointing at the cause. Forgetting
 * cannot store a wrong value, needs no knowledge of the new password, and is the only option
 * that copes with instances whose passwords have diverged.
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

const USER = 'first.last@example.com';
const OTHER_USER = 'second.person@example.com';

const DW_JSON = [
  '{',
  '  "hostname": "abcd-001.dx.commercecloud.salesforce.com",',
  `  "username": "${USER}",`,
  '  "password": "still-here",',
  '  "code-version": "version1",',
  '  "cartridge": ["app_storefront"]',
  '}',
  '',
].join('\n');

const SANDBOXES = [
  { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com', username: USER },
  { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com', username: USER },
  { id: 'partner', hostname: 'efgh-003.dx.commercecloud.salesforce.com', username: OTHER_USER },
];

const account = (username: string, host: string): string =>
  `dw-json-manager:${username}@${host}.dx.commercecloud.salesforce.com`;

const temporaryDirectories: string[] = [];

function makeWorkspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-forget-'));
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

/** Choose "Forget all stored passwords" from the chooser the command opens with. */
function chooseForget(): void {
  responses.quickPick.push((items: Array<{ label: string }>) =>
    items.find((item) => item.label.includes('Forget all')),
  );
}

/** Store a password for every sandbox, as a developer mid-cycle would have. */
async function storeAll(secrets: TestSecretStorage): Promise<void> {
  await secrets.store(account(USER, 'abcd-001'), 'expired');
  await secrets.store(account(USER, 'abcd-002'), 'expired');
  await secrets.store(account(OTHER_USER, 'efgh-003'), 'expired');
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

describe('forgetting every stored password', () => {
  it('removes them all once confirmed', async () => {
    makeWorkspace();
    const secrets = activateExtension();
    await storeAll(secrets);

    chooseForget();
    responses.warningMessage.push('Forget passwords');
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    expect(secrets.secrets.size).toBe(0);
  });

  it('removes nothing when the confirmation is declined', async () => {
    makeWorkspace();
    const secrets = activateExtension();
    await storeAll(secrets);

    chooseForget();
    responses.warningMessage.push(undefined);
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    expect(secrets.secrets.size).toBe(3);
  });

  it('leaves dw.json alone unless the re-entry offer is accepted', async () => {
    // Forgetting removes stored copies; it does not rewrite the connection file. The password
    // already in dw.json stays there, which is why the active instance gets an explicit offer
    // to replace it rather than being left silently stale.
    const dir = makeWorkspace();
    const secrets = activateExtension();
    await storeAll(secrets);
    const before = fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');

    chooseForget();
    responses.warningMessage.push('Forget passwords');
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toBe(before);
  });

  it('counts only the passwords that actually exist', async () => {
    // The confirmation has to state a real number, not the size of the sandbox list, or the
    // developer cannot tell what they are about to lose.
    makeWorkspace();
    const secrets = activateExtension();
    await secrets.store(account(USER, 'abcd-001'), 'expired');

    chooseForget();
    responses.warningMessage.push('Forget passwords');
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    expect(shown.warnings.join(' ')).toContain('1 sandbox');
    expect(shown.warnings.join(' ')).not.toContain('3 sandboxes');
  });

  it('says so when there is nothing stored', async () => {
    makeWorkspace();
    const secrets = activateExtension();

    chooseForget();
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    expect(shown.information.join(' ')).toContain('no stored passwords to forget');
    expect(secrets.secrets.size).toBe(0);
  });

  it('names the accounts affected, so the scope is visible before confirming', async () => {
    makeWorkspace();
    const secrets = activateExtension();
    await storeAll(secrets);

    chooseForget();
    responses.warningMessage.push('Forget passwords');
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    const warning = shown.warnings.join(' ');
    expect(warning).toContain(USER);
    expect(warning).toContain(OTHER_USER);
  });
});

describe('the next switch after forgetting', () => {
  it('asks for the password again', async () => {
    // The whole point: the credential is gone, so the ordinary switch flow prompts.
    const dir = makeWorkspace();
    const secrets = activateExtension();
    await storeAll(secrets);

    chooseForget();
    responses.warningMessage.push('Forget passwords');
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    // Now switch to QA, which had a stored password a moment ago.
    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('qa')),
    );
    responses.inputBox.push('the-new-password');
    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toContain('abcd-002');
    expect(secrets.secrets.get(account(USER, 'abcd-002'))).toBe('the-new-password');
  });
});

describe('no password is ever echoed', () => {
  it('keeps values out of every message, even while removing them', async () => {
    const CANARY = 'SUPERSECRET-CANARY-8820';
    makeWorkspace();
    const secrets = activateExtension();
    await secrets.store(account(USER, 'abcd-001'), CANARY);

    chooseForget();
    responses.warningMessage.push('Forget passwords');
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    const everythingShown = [
      ...shown.information,
      ...shown.warnings,
      ...shown.errors,
      ...shown.statusMessages,
    ].join(' ');
    expect(everythingShown).not.toContain(CANARY);
  });
});

describe('the instance you are pointed at right now', () => {
  // dw.json carries its own copy of the password and Prophet reads it from there, so a
  // rotation breaks uploads before this command is ever run. Forgetting does not make that
  // worse, but the active instance is the one case a switch cannot fix — the developer is
  // already on it — so it is offered directly.

  it('offers to re-enter its password, and says why', async () => {
    makeWorkspace();
    const secrets = activateExtension();
    await storeAll(secrets);

    chooseForget();
    responses.warningMessage.push('Forget passwords');
    responses.informationMessage.push('Later');
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    const shownText = shown.information.join(' ');
    expect(shownText).toContain('dev');
    // The reason must be in the message body: `detail` is rendered only on modal dialogs, so
    // anything put there is invisible on a notification like this one.
    expect(shownText).toContain('dw.json');
    expect(shown.informationActions.flat()).toContain('Enter it now');
  });

  it('writes the new password to dw.json when accepted', async () => {
    const dir = makeWorkspace();
    const secrets = activateExtension();
    await storeAll(secrets);

    chooseForget();
    responses.warningMessage.push('Forget passwords');
    responses.informationMessage.push('Enter it now');
    responses.inputBox.push('the-new-password');
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    const written = fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');
    expect(written).toContain('"password": "the-new-password"');
    // Everything else in the file is untouched, as with any other write.
    expect(written).toContain('"cartridge": ["app_storefront"]');
    expect(written).toContain('"code-version": "version1"');

    // And it is stored, so the next switch back does not ask again.
    expect(secrets.secrets.get(account(USER, 'abcd-001'))).toBe('the-new-password');
  });

  it('leaves dw.json alone when the offer is declined', async () => {
    const dir = makeWorkspace();
    const secrets = activateExtension();
    await storeAll(secrets);
    const before = fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');

    chooseForget();
    responses.warningMessage.push('Forget passwords');
    responses.informationMessage.push('Later');
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toBe(before);
    expect(secrets.secrets.size).toBe(0);
  });

  it('does not offer when the active instance had no stored password', async () => {
    // Nothing was forgotten for it, so there is nothing to put back.
    makeWorkspace();
    const secrets = activateExtension();
    await secrets.store(account(USER, 'abcd-002'), 'expired');

    chooseForget();
    responses.warningMessage.push('Forget passwords');
    await registeredCommands.get('sfccSandboxSwitcher.updatePassword')?.();

    expect(shown.informationActions.flat()).not.toContain('Enter it now');
    expect(shown.information.join(' ')).toContain('next switch');
  });

  it('does not offer when a different sandbox was the one forgotten', async () => {
    // The active instance still has its own working credential. Offering to replace it
    // because a *different* sandbox was cleared is asking for something nobody needs — and
    // the absence of a stored password is not what justifies the prompt; having just removed
    // this instance's password is.
    makeWorkspace();
    const secrets = activateExtension();
    await secrets.store(account(USER, 'abcd-002'), 'expired');

    // Press the overflow on the row for a sandbox that is NOT the one in use.
    responses.quickPickItemButton.push((items: Array<{ label: string; buttons?: unknown[] }>) => {
      const item = items.find((entry) => entry.label.includes('qa'));
      return { item, button: item?.buttons?.[1] };
    });
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Forget stored password')),
    );

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(shown.informationActions.flat()).not.toContain('Enter it now');
  });
});

describe('every way of clearing a password offers the same replacement', () => {
  // The hole is in the *state*, not in any one command: the prompt that collects a password
  // happens on a switch, and there is no switch available to the instance already in use. So
  // each path that can remove a credential has to close it, and they share one rule.

  it('Clear Stored Password offers it', async () => {
    const dir = makeWorkspace();
    const secrets = activateExtension();
    await storeAll(secrets);

    responses.informationMessage.push('Enter it now');
    responses.inputBox.push('replacement');
    await registeredCommands.get('sfccSandboxSwitcher.clearCredential')?.();

    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toContain(
      '"password": "replacement"',
    );
    expect(secrets.secrets.get(account(USER, 'abcd-001'))).toBe('replacement');
  });

  it("the row's Forget stored password offers it for the active sandbox", async () => {
    const dir = makeWorkspace();
    const secrets = activateExtension();
    await storeAll(secrets);

    // Press the overflow on the row for the sandbox currently in use.
    responses.quickPickItemButton.push((items: Array<{ label: string; buttons?: unknown[] }>) => {
      const item = items.find((entry) => entry.label.includes('dev'));
      return { item, button: item?.buttons?.[1] };
    });
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Forget stored password')),
    );
    responses.informationMessage.push('Enter it now');
    responses.inputBox.push('replacement');

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toContain(
      '"password": "replacement"',
    );
  });

  it('does not offer when the cleared sandbox is not the one in use', async () => {
    // Switching there will collect it, so there is nothing to close.
    const dir = makeWorkspace();
    const secrets = activateExtension();
    await storeAll(secrets);
    const before = fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');

    responses.quickPickItemButton.push((items: Array<{ label: string; buttons?: unknown[] }>) => {
      const item = items.find((entry) => entry.label.includes('qa'));
      return { item, button: item?.buttons?.[1] };
    });
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Forget stored password')),
    );

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toBe(before);
    expect(shown.informationActions.flat()).not.toContain('Enter it now');
  });

  it('does not prompt merely because nothing is stored', async () => {
    // A fresh install on a project whose dw.json already works has nothing stored either.
    // Asking there would be demanding a password nobody needs.
    const dir = makeWorkspace();
    const secrets = activateExtension();
    const before = fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');

    // Open the picker and dismiss it: a refresh happens, and nothing is stored.
    responses.quickPickAccept.push(undefined);
    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(shown.information).toEqual([]);
    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toBe(before);
    expect(secrets.secrets.size).toBe(0);
  });
});
