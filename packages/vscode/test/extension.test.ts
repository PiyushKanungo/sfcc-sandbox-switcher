/**
 * Extension behaviour, driven against a real `dw.json` on disk with a mocked editor API.
 *
 * These cover the acceptance criteria that do not need a running editor: A7 (hide when there
 * is no connection file), A8 (reflect an external edit), A9 (confirm a protected switch),
 * plus R1's rendering and R13's no-echo guarantee at the UI layer.
 *
 * A3 — that Prophet picks up the change on next save — is genuinely untestable here and is
 * reserved for the field test.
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

const DW_JSON = [
  '{',
  '  "hostname": "abcd-001.dx.commercecloud.salesforce.com",',
  '  "username": "first.last@example.com",',
  '  "password": "placeholder",',
  '  "code-version": "version1",',
  '  "cartridge": ["app_storefront", "int_vendor"],',
  '  "sitecode": "RefArch"',
  '}',
  '',
].join('\n');

const temporaryDirectories: string[] = [];

function makeWorkspace(options: { dwJson?: string; sandboxes?: unknown; dwJs?: boolean } = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-ext-'));
  temporaryDirectories.push(dir);

  if (options.dwJs === true) {
    fs.writeFileSync(path.join(dir, 'dw.js'), 'module.exports = {};\n');
  } else if (options.dwJson !== undefined) {
    fs.writeFileSync(path.join(dir, 'dw.json'), options.dwJson);
  }

  if (options.sandboxes !== undefined) {
    fs.writeFileSync(
      path.join(dir, 'sandboxes.json'),
      JSON.stringify({ sandboxes: options.sandboxes }, null, 2),
    );
  }

  setWorkspaceFolder(dir);
  return dir;
}

/** Activate the extension against the current mocked workspace. */
function activateExtension(): { secrets: TestSecretStorage; subscriptions: unknown[] } {
  const secrets = new TestSecretStorage();
  const subscriptions: unknown[] = [];
  activate({ secrets, subscriptions } as never);
  return { secrets, subscriptions };
}

beforeEach(() => {
  resetMock();
  registeredCommands.clear();
  // The extension reads its own configuration; leave it at defaults unless a test changes it.
  mock.state.configuration = {};
});

afterAll(() => {
  for (const dir of temporaryDirectories) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('activation', () => {
  it('registers every contributed command', () => {
    makeWorkspace({ dwJson: DW_JSON });
    activateExtension();

    // Derived from the manifest rather than hardcoded: a command declared but never
    // registered shows up in the palette and does nothing when clicked.
    const manifest = require('../package.json') as {
      contributes: { commands: Array<{ command: string }> };
    };
    const declared = manifest.contributes.commands.map((entry) => entry.command).sort();

    expect([...registeredCommands.keys()].sort()).toEqual(declared);
  });

  it('does not throw when there is no workspace at all', () => {
    expect(() => activateExtension()).not.toThrow();
  });
});

describe('R1 — the indicator', () => {
  it('shows the shortened hostname and code version', () => {
    makeWorkspace({ dwJson: DW_JSON });
    activateExtension();

    expect(mock.lastStatusBarItem?.visible).toBe(true);
    expect(mock.lastStatusBarItem?.text).toContain('abcd-001');
    expect(mock.lastStatusBarItem?.text).toContain('version1');
  });

  it('marks a host that is not in the sandbox list', () => {
    makeWorkspace({ dwJson: DW_JSON });
    activateExtension();
    // No sandboxes.json, so the active host is unrecognised.
    expect(mock.lastStatusBarItem?.text).toContain('$(question)');
  });

  it('does not mark a host that is in the list', () => {
    makeWorkspace({
      dwJson: DW_JSON,
      sandboxes: [{ id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }],
    });
    activateExtension();

    expect(mock.lastStatusBarItem?.text).not.toContain('$(question)');
  });

  it('gives a protected instance the warning background', () => {
    makeWorkspace({
      dwJson: DW_JSON,
      sandboxes: [
        { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com', protected: true },
      ],
    });
    activateExtension();

    expect(mock.lastStatusBarItem?.text).toContain('$(shield)');
    expect(mock.lastStatusBarItem?.backgroundColor?.id).toBe('statusBarItem.warningBackground');
  });

  it('leaves an ordinary instance unhighlighted', () => {
    makeWorkspace({
      dwJson: DW_JSON,
      sandboxes: [{ id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }],
    });
    activateExtension();

    expect(mock.lastStatusBarItem?.backgroundColor).toBeUndefined();
  });
});

describe('A7 — nothing to show, nothing shown', () => {
  it('hides the indicator when the folder has no connection file', () => {
    makeWorkspace({});
    activateExtension();

    expect(mock.lastStatusBarItem?.visible).toBe(false);
    expect(shown.errors).toEqual([]);
    expect(shown.warnings).toEqual([]);
  });
});

describe('dw.js', () => {
  it('reports it as unwritable rather than rewriting it', () => {
    makeWorkspace({ dwJs: true });
    activateExtension();

    expect(mock.lastStatusBarItem?.visible).toBe(true);
    expect(mock.lastStatusBarItem?.text).toContain('dw.js');
    expect(mock.lastStatusBarItem?.backgroundColor?.id).toBe('statusBarItem.warningBackground');
  });
});

describe('malformed dw.json', () => {
  it('reports the problem without quoting the file contents (R13)', () => {
    makeWorkspace({ dwJson: '{ "password": "SECRET-CANARY", "hostname": }' });
    activateExtension();

    expect(mock.lastStatusBarItem?.text).toContain('$(error)');
    const tooltip = JSON.stringify(mock.lastStatusBarItem?.tooltip ?? '');
    expect(tooltip).not.toContain('SECRET-CANARY');
  });
});

describe('A8 — external edits are reflected', () => {
  it('picks up a hand edit on the next refresh', async () => {
    const dir = makeWorkspace({ dwJson: DW_JSON });
    activateExtension();
    expect(mock.lastStatusBarItem?.text).toContain('abcd-001');

    // Somebody edits dw.json outside the editor.
    fs.writeFileSync(
      path.join(dir, 'dw.json'),
      DW_JSON.replace('abcd-001', 'efgh-002').replace('version1', 'version2'),
    );

    // Any command triggers a refresh; the watcher does the same in the real editor.
    responses.quickPickAccept.push(undefined);
    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(mock.lastStatusBarItem?.text).toContain('efgh-002');
    expect(mock.lastStatusBarItem?.text).toContain('version2');
  });
});

describe('switching', () => {
  const sandboxes = [
    {
      id: 'dev',
      hostname: 'abcd-001.dx.commercecloud.salesforce.com',
      username: 'first.last@example.com',
    },
    {
      id: 'integration',
      label: 'Shared integration',
      hostname: 'efgh-002.dx.commercecloud.salesforce.com',
      username: 'first.last@example.com',
      codeVersion: 'version2',
      protected: true,
    },
  ];

  it('writes the new target and preserves every other key', async () => {
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes });
    const { secrets } = activateExtension();
    secrets.secrets.set(
      'dw-json-manager:first.last@example.com@efgh-002.dx.commercecloud.salesforce.com',
      'stored-password',
    );

    // Choose the "Shared integration" entry, and confirm the protected prompt.
    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Shared integration')),
    );
    responses.warningMessage.push('Switch');

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    const written = fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');
    expect(written).toContain('"hostname": "efgh-002.dx.commercecloud.salesforce.com"');
    expect(written).toContain('"code-version": "version2"');
    expect(written).toContain('"password": "stored-password"');
    // A2: the vendor keys survive.
    expect(written).toContain('"cartridge": ["app_storefront", "int_vendor"]');
    expect(written).toContain('"sitecode": "RefArch"');
  });

  it('leaves code-version alone for a sandbox that does not declare one', async () => {
    // Which code version you deploy into is the developer's decision, not a property of the
    // instance. Switching must not quietly change it.
    const sandboxesWithoutCodeVersion = [
      {
        id: 'plain',
        hostname: 'efgh-002.dx.commercecloud.salesforce.com',
        username: 'first.last@example.com',
      },
    ];
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes: sandboxesWithoutCodeVersion });
    const { secrets } = activateExtension();
    secrets.secrets.set(
      'dw-json-manager:first.last@example.com@efgh-002.dx.commercecloud.salesforce.com',
      'stored',
    );

    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('plain')),
    );

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    const written = fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');
    expect(written).toContain('"hostname": "efgh-002.dx.commercecloud.salesforce.com"');
    // Unchanged from the original file.
    expect(written).toContain('"code-version": "version1"');
  });

  it('leaves code-version alone for a free-text target', async () => {
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes });
    const { secrets } = activateExtension();
    secrets.secrets.set(
      'dw-json-manager:first.last@example.com@wxyz-009.dx.commercecloud.salesforce.com',
      'stored',
    );

    responses.quickPickTyped.push('wxyz-009');
    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Switch to')),
    );

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toContain(
      '"code-version": "version1"',
    );
  });

  it('A9 — does not write when a protected switch is declined', async () => {
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes });
    activateExtension();

    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Shared integration')),
    );
    // The user dismisses the confirmation.
    responses.warningMessage.push(undefined);

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toBe(DW_JSON);
  });

  it('R7 — prompts once for an unknown password and stores it in the keychain', async () => {
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes });
    const { secrets } = activateExtension();

    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Shared integration')),
    );
    responses.warningMessage.push('Switch');
    responses.inputBox.push('freshly-entered-password');

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(
      secrets.secrets.get(
        'dw-json-manager:first.last@example.com@efgh-002.dx.commercecloud.salesforce.com',
      ),
    ).toBe('freshly-entered-password');
    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toContain(
      '"password": "freshly-entered-password"',
    );
  });

  it('R4 — expands a bare sandbox id typed as free text', async () => {
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes });
    const { secrets } = activateExtension();
    secrets.secrets.set(
      'dw-json-manager:first.last@example.com@wxyz-009.dx.commercecloud.salesforce.com',
      'stored-for-adhoc',
    );

    // Type an id that is in nobody's list, then take the offered ad-hoc target.
    responses.quickPickTyped.push('wxyz-009');
    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Switch to')),
    );

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    const written = fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');
    expect(written).toContain('"hostname": "wxyz-009.dx.commercecloud.salesforce.com"');
    expect(written).toContain('"password": "stored-for-adhoc"');
    // The code version is not part of an ad-hoc target, so it must be left as it was.
    expect(written).toContain('"code-version": "version1"');
  });

  it('R4 — accepts a pasted Business Manager URL', async () => {
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes });
    const { secrets } = activateExtension();
    secrets.secrets.set(
      'dw-json-manager:first.last@example.com@wxyz-009.dx.commercecloud.salesforce.com',
      'stored',
    );

    responses.quickPickTyped.push(
      'https://wxyz-009.dx.commercecloud.salesforce.com/on/demandware.store/Sites-Site?x=1',
    );
    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Switch to')),
    );

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toContain(
      '"hostname": "wxyz-009.dx.commercecloud.salesforce.com"',
    );
  });

  it('does not offer an ad-hoc target that duplicates a configured one', async () => {
    makeWorkspace({ dwJson: DW_JSON, sandboxes });
    activateExtension();

    let offered: Array<{ label: string }> = [];
    responses.quickPickTyped.push('efgh-002');
    responses.quickPickAccept.push((items: Array<{ label: string }>) => {
      offered = items;
      return undefined;
    });

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(offered.filter((item) => item.label.includes('Switch to'))).toHaveLength(0);
    expect(offered.some((item) => item.label.includes('Shared integration'))).toBe(true);
  });
});

describe('typing an address you want to keep', () => {
  const sandboxes = [
    {
      id: 'dev',
      hostname: 'abcd-001.dx.commercecloud.salesforce.com',
      username: 'first.last@example.com',
    },
  ];

  it('offers to add it, not only to switch to it', async () => {
    // The failure this covers: a developer types an address meaning to save it, presses
    // Enter on the only obvious row, and ends up repointed with nothing added.
    makeWorkspace({ dwJson: DW_JSON, sandboxes });
    activateExtension();

    responses.quickPickTyped.push('wxyz-009');
    responses.quickPickAccept.push(undefined);
    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    const labels = (mock.lastQuickPick?.items as Array<{ label: string }>).map((i) => i.label);
    expect(labels.some((label) => label.includes('Switch to wxyz-009'))).toBe(true);
    expect(labels.some((label) => label.includes('Add wxyz-009 to your list'))).toBe(true);
  });

  it('adds it without asking for the address again, then switches to it', async () => {
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes });
    activateExtension();

    responses.quickPickTyped.push('wxyz-009');
    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Add wxyz-009')),
    );
    // Short name, label, username, code version — no address prompt.
    responses.inputBox.push('wxyz', '', 'first.last@example.com', '');
    responses.quickPick.push((items: Array<{ label: string }>) => items[0]);
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('This project')),
    );
    // Then the password for the switch that follows.
    responses.inputBox.push('new-password');

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    const list = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<{ id: string; hostname: string }>;
    };
    expect(list.sandboxes.map((entry) => entry.hostname)).toContain(
      'wxyz-009.dx.commercecloud.salesforce.com',
    );

    // Saving it was in service of using it.
    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toContain('wxyz-009');
    // Every queued answer was consumed; an extra address prompt would have eaten one.
    expect(responses.inputBox).toHaveLength(0);
  });

  it('counts only the questions it will actually ask', async () => {
    // Seeded with the address, so the chain is five questions and must not open at "2 of 6".
    makeWorkspace({ dwJson: DW_JSON, sandboxes });
    activateExtension();

    responses.quickPickTyped.push('wxyz-009');
    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Add wxyz-009')),
    );
    responses.inputBox.push(undefined); // back out at the first question asked

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(mock.shown.inputBoxTitles[0]).toContain('step 1 of 5');
  });

  it('leaves the list alone when the add is abandoned', async () => {
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes });
    activateExtension();
    const before = fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8');
    const dwJsonBefore = fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');

    responses.quickPickTyped.push('wxyz-009');
    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Add wxyz-009')),
    );
    responses.inputBox.push(undefined);

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')).toBe(before);
    // And it does not switch to something it did not save.
    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toBe(dwJsonBefore);
  });
});

describe('switching to an address you typed', () => {
  const sandboxes = [
    {
      id: 'dev',
      hostname: 'abcd-001.dx.commercecloud.salesforce.com',
      username: 'first.last@example.com',
    },
  ];

  /** Type an address, accept the ad-hoc row, supply the password. */
  function switchToTyped(host: string): void {
    responses.quickPickTyped.push(host);
    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Switch to')),
    );
  }

  it('offers to save it afterwards', async () => {
    // Typing an address is a supported way to switch, but it used to be a dead end: the
    // sandbox you just proved you use was still missing from your list.
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes });
    activateExtension();

    switchToTyped('wxyz-009');
    responses.inputBox.push('typed-password');
    mock.responses.informationMessage.push('Save it');
    // The add flow, seeded with the address and username it already knows.
    responses.inputBox.push('wxyz', '', 'first.last@example.com', '');
    responses.quickPick.push((items: Array<{ label: string }>) => items[0]); // not protected
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('This project')),
    );

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    const list = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<{ id: string; hostname: string }>;
    };
    expect(list.sandboxes.map((entry) => entry.hostname)).toContain(
      'wxyz-009.dx.commercecloud.salesforce.com',
    );
  });

  it('does not ask again for the address it already knows', async () => {
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes });
    activateExtension();

    switchToTyped('wxyz-009');
    responses.inputBox.push('typed-password');
    mock.responses.informationMessage.push('Save it');
    responses.inputBox.push('wxyz', '', 'first.last@example.com', '');
    responses.quickPick.push((items: Array<{ label: string }>) => items[0]);
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('This project')),
    );

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    // Every queued answer was consumed: an extra address prompt would have eaten one and
    // left the flow misaligned.
    expect(responses.inputBox).toHaveLength(0);
    const list = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<{ id: string }>;
    };
    expect(list.sandboxes.map((entry) => entry.id)).toContain('wxyz');
  });

  it('saves nothing when the offer is declined', async () => {
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes });
    activateExtension();

    switchToTyped('wxyz-009');
    responses.inputBox.push('typed-password');
    mock.responses.informationMessage.push('Not now');

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    const list = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<{ id: string }>;
    };
    expect(list.sandboxes).toHaveLength(1);
    // The switch itself still happened.
    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toContain('wxyz-009');
  });

  it('does not offer for a sandbox already in the list', async () => {
    makeWorkspace({ dwJson: DW_JSON, sandboxes });
    const { secrets } = activateExtension();
    secrets.secrets.set(
      'dw-json-manager:first.last@example.com@abcd-001.dx.commercecloud.salesforce.com',
      'stored',
    );

    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('dev')),
    );

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    expect(shown.information.join(' ')).not.toContain('not in your sandbox list');
  });
});

describe('the picker focuses where you already are', () => {
  const sandboxes = [
    { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
    { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com' },
    { id: 'integration', hostname: 'efgh-003.dx.commercecloud.salesforce.com' },
  ];

  it('highlights the active sandbox, not the first one', async () => {
    // Enter on an unchanged picker must not move you. The row VS Code highlights is the row
    // Enter activates, so highlighting the first entry while you are on the third turns a
    // glance at the list into a silent sandbox change.
    makeWorkspace({
      dwJson: DW_JSON.replace('abcd-001', 'efgh-003'),
      sandboxes,
    });
    activateExtension();

    responses.quickPickAccept.push(undefined); // dismiss without choosing
    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    const focused = mock.lastQuickPick?.activeItems?.[0] as { label?: string } | undefined;
    expect(focused?.label).toContain('integration');
  });

  it('focuses what the user typed, not where they are', async () => {
    // Once an address is typed, that is what they are aiming at.
    makeWorkspace({ dwJson: DW_JSON, sandboxes });
    activateExtension();

    responses.quickPickTyped.push('wxyz-009');
    responses.quickPickAccept.push(undefined);
    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    const focused = mock.lastQuickPick?.activeItems?.[0] as { label?: string } | undefined;
    expect(focused?.label).toContain('Switch to');
  });

  it('does not force focus when the active host is not in the list', async () => {
    makeWorkspace({ dwJson: DW_JSON, sandboxes: [sandboxes[1]] });
    activateExtension();

    responses.quickPickAccept.push(undefined);
    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    const focused = mock.lastQuickPick?.activeItems?.[0] as { label?: string } | undefined;
    expect(focused).toBeUndefined();
  });
});

describe('editing a sandbox without opening the JSON (R5)', () => {
  const sandboxes = [
    {
      id: 'dev',
      label: 'My dev sandbox',
      hostname: 'abcd-001.dx.commercecloud.salesforce.com',
      codeVersion: 'version1',
      username: 'first.last@example.com',
    },
  ];

  /** Drive: pick the sandbox, pick the field, supply the value. */
  function drive(fieldLabel: string, value?: string): void {
    responses.quickPick.push((items: Array<{ label: string }>) => items[0]); // the sandbox
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label === fieldLabel),
    );
    if (value !== undefined) {
      responses.inputBox.push(value);
    }
  }

  it('changes the code version', async () => {
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes });
    activateExtension();

    drive('Code version', 'version9');
    await registeredCommands.get('sfccSandboxSwitcher.editSandbox')?.();

    const written = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<Record<string, unknown>>;
    };
    expect(written.sandboxes[0]?.['codeVersion']).toBe('version9');
    // Nothing else moved.
    expect(written.sandboxes[0]?.['label']).toBe('My dev sandbox');
    expect(written.sandboxes[0]?.['username']).toBe('first.last@example.com');
  });

  it('clears a field when the value is left blank', async () => {
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes });
    activateExtension();

    drive('Code version', '');
    await registeredCommands.get('sfccSandboxSwitcher.editSandbox')?.();

    const written = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<Record<string, unknown>>;
    };
    expect(written.sandboxes[0]).not.toHaveProperty('codeVersion');
    expect(written.sandboxes[0]?.['label']).toBe('My dev sandbox');
  });

  it('normalises a new address', async () => {
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes });
    activateExtension();

    drive('Address', 'efgh-002');
    await registeredCommands.get('sfccSandboxSwitcher.editSandbox')?.();

    const written = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<Record<string, unknown>>;
    };
    expect(written.sandboxes[0]?.['hostname']).toBe('efgh-002.dx.commercecloud.salesforce.com');
  });

  it('toggles protected through a quick pick, not a text box', async () => {
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes });
    activateExtension();

    responses.quickPick.push((items: Array<{ label: string }>) => items[0]);
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label === 'Protected'),
    );
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Yes')),
    );

    await registeredCommands.get('sfccSandboxSwitcher.editSandbox')?.();

    const written = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<Record<string, unknown>>;
    };
    expect(written.sandboxes[0]?.['protected']).toBe(true);
  });

  it('writes nothing when the user backs out', async () => {
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes });
    const before = fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8');
    activateExtension();

    responses.quickPick.push(undefined); // dismissed at the sandbox picker
    await registeredCommands.get('sfccSandboxSwitcher.editSandbox')?.();

    expect(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')).toBe(before);
  });

  it('is reachable from the pencil on a picker row, without re-asking which sandbox', async () => {
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes });
    activateExtension();

    // Click the pencil on the "My dev sandbox" row rather than selecting it.
    responses.quickPickItemButton.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('My dev sandbox')),
    );
    // Straight to the field list — no "which one?" step.
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label === 'Code version'),
    );
    responses.inputBox.push('version-from-pencil');

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    const written = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<Record<string, unknown>>;
    };
    expect(written.sandboxes[0]?.['codeVersion']).toBe('version-from-pencil');
  });

  it('does not switch sandbox when the pencil is used', async () => {
    // Clicking edit must not also repoint dw.json at that sandbox.
    const dir = makeWorkspace({ dwJson: DW_JSON, sandboxes });
    activateExtension();

    responses.quickPickItemButton.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('My dev sandbox')),
    );
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label === 'Label'),
    );
    responses.inputBox.push('Renamed');

    await registeredCommands.get('sfccSandboxSwitcher.switch')?.();

    // dw.json still points where it did.
    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toContain(
      '"hostname": "abcd-001.dx.commercecloud.salesforce.com"',
    );
  });

  it('says so when there is nothing to edit', async () => {
    makeWorkspace({ dwJson: DW_JSON });
    activateExtension();

    await registeredCommands.get('sfccSandboxSwitcher.editSandbox')?.();

    expect(shown.information.join(' ')).toContain('no sandboxes to edit');
  });
});

describe('a personal list kept somewhere the user chose', () => {
  it('is read from the configured path', () => {
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-elsewhere-'));
    temporaryDirectories.push(elsewhere);
    const listFile = path.join(elsewhere, 'my-sandboxes.json');
    fs.writeFileSync(
      listFile,
      JSON.stringify({
        sandboxes: [{ id: 'chosen', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }],
      }),
    );

    makeWorkspace({ dwJson: DW_JSON });
    mock.state.configuration['sfccSandboxSwitcher.sandboxListPath'] = listFile;

    activateExtension();

    // The active host matches the entry from the chosen location, so it is not marked unknown.
    expect(mock.lastStatusBarItem?.text).not.toContain('$(question)');
  });
});

describe('R11 — Business Manager', () => {
  it('opens the active instance', async () => {
    makeWorkspace({ dwJson: DW_JSON });
    activateExtension();

    await registeredCommands.get('sfccSandboxSwitcher.openBusinessManager')?.();

    expect(shown.openedExternal).toEqual([
      'https://abcd-001.dx.commercecloud.salesforce.com/on/demandware.store/Sites-Site',
    ]);
  });
});

describe('R14 — warn when dw.json can be committed', () => {
  it('warns inside a repository with no matching .gitignore rule', () => {
    const dir = makeWorkspace({ dwJson: DW_JSON });
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });

    activateExtension();

    expect(shown.warnings.join(' ')).toContain('.gitignore');
  });

  it('stays quiet when dw.json is ignored', () => {
    const dir = makeWorkspace({ dwJson: DW_JSON });
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.gitignore'), 'dw.json\n');

    activateExtension();

    expect(shown.warnings).toEqual([]);
  });

  it('stays quiet outside a repository', () => {
    makeWorkspace({ dwJson: DW_JSON });
    activateExtension();
    expect(shown.warnings).toEqual([]);
  });

  it('respects the setting that turns it off', () => {
    const dir = makeWorkspace({ dwJson: DW_JSON });
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    mock.state.configuration['sfccSandboxSwitcher.warnWhenDwJsonIsCommittable'] = false;

    activateExtension();

    expect(shown.warnings).toEqual([]);
  });
});
