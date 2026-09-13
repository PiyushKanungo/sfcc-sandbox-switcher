/**
 * Opening Business Manager, the logs, and a storefront.
 *
 * The first two are derivable from the hostname and need no configuration. The third takes two
 * facts that belong in different places, and keeping them apart is what makes it explainable:
 * a **site** is the project's, identical on every instance, so it is declared once for the
 * whole list; an **alias** is one instance's, because a domain answers on exactly one box, so
 * it is set per sandbox and always against a site the project already has.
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

const DW_JSON = [
  '{',
  '  "hostname": "abcd-001.dx.commercecloud.salesforce.com",',
  `  "username": "${USER}",`,
  '  "password": "placeholder",',
  '  "code-version": "version1"',
  '}',
  '',
].join('\n');

const temporaryDirectories: string[] = [];

function makeWorkspace(sandboxes: unknown, sites?: unknown): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-open-'));
  temporaryDirectories.push(dir);
  fs.writeFileSync(path.join(dir, 'dw.json'), DW_JSON);
  fs.writeFileSync(
    path.join(dir, 'sandboxes.json'),
    JSON.stringify(sites === undefined ? { sandboxes } : { sites, sandboxes }, null, 2),
  );
  setWorkspaceFolder(dir);
  return dir;
}

/** The list file as written on disk. */
function readList(dir: string): {
  sites?: Array<string | { site: string; label?: string }>;
  sandboxes: Array<{ id: string; aliases?: Record<string, string> }>;
} {
  return JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as never;
}

function activateExtension(): TestSecretStorage {
  const secrets = new TestSecretStorage();
  activate({ secrets, subscriptions: [] } as never);
  return secrets;
}

/** Press the overflow button on the row whose label contains `id`, then choose an action. */
function openMenu(id: string, action: string): void {
  responses.quickPickItemButton.push((items: Array<{ label: string; buttons?: unknown[] }>) => {
    const item = items.find((entry) => entry.label.includes(id));
    return { item, button: item?.buttons?.[1] };
  });
  responses.quickPick.push((items: Array<{ label: string }>) =>
    items.find((item) => item.label.includes(action)),
  );
}

/** Choose the row whose label contains `text` at the next quick pick. */
function choose(text: string): void {
  responses.quickPick.push((items: Array<{ label: string }>) =>
    items.find((item) => item.label.includes(text)),
  );
}

const runPicker = async (): Promise<void> => {
  await registeredCommands.get('sfccSandboxSwitcher.switch')?.();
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

describe('Business Manager', () => {
  it('opens for the row it was chosen from, not the active instance', async () => {
    makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
      { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com' },
    ]);
    activateExtension();

    openMenu('qa', 'Open Business Manager');
    await runPicker();

    expect(shown.openedExternal.join(' ')).toContain('abcd-002');
    expect(shown.openedExternal.join(' ')).toContain('Sites-Site');
  });
});

describe('logs', () => {
  it('open the WebDAV log directory for that instance', async () => {
    makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
      { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com' },
    ]);
    activateExtension();

    openMenu('qa', 'Open logs');
    await runPicker();

    expect(shown.openedExternal.join(' ')).toContain('abcd-002');
    expect(shown.openedExternal.join(' ')).toContain('webdav/Sites/Logs');
  });

  it('need no configuration, since the path is the same on every instance', async () => {
    makeWorkspace([{ id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }]);
    activateExtension();

    openMenu('dev', 'Open logs');
    await runPicker();

    // No prompt was needed to get there.
    expect(responses.inputBox).toHaveLength(0);
    expect(shown.openedExternal).toHaveLength(1);
  });
});

describe('opening anything never switches sandbox', () => {
  it('leaves dw.json alone', async () => {
    const dir = makeWorkspace(
      [
        { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
        { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com' },
      ],
      ['RefArch'],
    );
    activateExtension();
    const before = fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');

    openMenu('qa', 'Open storefront');
    await runPicker();

    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toBe(before);
    // And it opened the row's instance, not the active one.
    expect(shown.openedExternal.join(' ')).toContain('abcd-002');
  });
});

describe('a site belongs to the project and works on every sandbox', () => {
  it('opens the standard address, built from the sandbox you asked from', async () => {
    makeWorkspace(
      [
        { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
        { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com' },
      ],
      ['RefArch'],
    );
    activateExtension();

    openMenu('qa', 'Open storefront');
    await runPicker();

    expect(shown.openedExternal.join(' ')).toContain('abcd-002');
    expect(shown.openedExternal.join(' ')).toContain('Sites-RefArch-Site');
  });

  it('asks which site when the project has several', async () => {
    makeWorkspace(
      [{ id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }],
      ['RefArch', { site: 'RefArchGlobal', label: 'EU storefront' }],
    );
    activateExtension();

    openMenu('dev', 'Open storefront');
    choose('EU storefront');
    await runPicker();

    expect(shown.openedExternal.join(' ')).toContain('Sites-RefArchGlobal-Site');
  });

  it('adds a site for every sandbox, with no confirmation', async () => {
    const dir = makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
      { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com' },
    ]);
    activateExtension();

    openMenu('dev', 'Open storefront');
    responses.inputBox.push('RefArch');
    responses.inputBox.push('');
    await runPicker();

    expect(shown.openedExternal.join(' ')).toContain('Sites-RefArch-Site');
    const list = readList(dir);
    expect(list.sites).toEqual(['RefArch']);
    // Nothing landed on an entry: a site is not a per-sandbox fact.
    expect(list.sandboxes[0]).not.toHaveProperty('sites');
    expect(list.sandboxes[1]).not.toHaveProperty('sites');
    // And nothing asked whether to keep it.
    expect(shown.informationActions.flat()).toEqual([]);
  });

  it('refuses an address where a site id belongs, while it can still be fixed', async () => {
    makeWorkspace([{ id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }]);
    activateExtension();

    openMenu('dev', 'Open storefront');
    responses.inputBox.push('https://shop.example.com');
    await runPicker();

    expect(shown.inputRejections.join(' ')).toContain('alias instead');
  });

  it('refuses a site the project already has', async () => {
    makeWorkspace(
      [{ id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }],
      ['RefArch', 'RefArchGlobal'],
    );
    activateExtension();

    openMenu('dev', 'Open storefront');
    choose('Add a site');
    responses.inputBox.push('RefArch');
    await runPicker();

    expect(shown.inputRejections.join(' ')).toContain('already listed');
  });
});

describe('an alias is where one sandbox answers for a site', () => {
  const aliased = [
    {
      id: 'dev',
      hostname: 'abcd-001.dx.commercecloud.salesforce.com',
      aliases: { RefArch: 'https://dev-shop.example.com' },
    },
    { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com' },
  ];

  it('opens the alias instead of building the standard path', async () => {
    makeWorkspace(aliased, ['RefArch']);
    activateExtension();

    openMenu('dev', 'Open storefront');
    await runPicker();

    expect(shown.openedExternal.join(' ')).toBe('https://dev-shop.example.com');
  });

  it('leaves every other sandbox on its own standard address', async () => {
    // The failure this prevents: qa's row opening dev's domain.
    makeWorkspace(aliased, ['RefArch']);
    activateExtension();

    openMenu('qa', 'Open storefront');
    await runPicker();

    expect(shown.openedExternal.join(' ')).toContain('abcd-002');
    expect(shown.openedExternal.join(' ')).not.toContain('dev-shop.example.com');
  });

  it('applies only to the site it was set against', async () => {
    makeWorkspace(aliased, ['RefArch', 'RefArchGlobal']);
    activateExtension();

    openMenu('dev', 'Open storefront');
    choose('RefArchGlobal');
    await runPicker();

    expect(shown.openedExternal.join(' ')).toContain('Sites-RefArchGlobal-Site');
  });

  it('is set from the row menu, against a site the project already has', async () => {
    const dir = makeWorkspace(
      [{ id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }],
      ['RefArch', 'RefArchGlobal'],
    );
    activateExtension();

    openMenu('dev', 'Storefront aliases');
    choose('RefArchGlobal');
    responses.inputBox.push('https://dev-eu.example.com');
    choose('Done');
    await runPicker();

    expect(readList(dir).sandboxes[0]?.aliases).toEqual({
      RefArchGlobal: 'https://dev-eu.example.com',
    });
  });

  it('sets several in one visit, which is the point of the list', async () => {
    // Five sites and one question meant walking back in four more times.
    const dir = makeWorkspace(
      [{ id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }],
      ['RefArch', 'RefArchGlobal'],
    );
    activateExtension();

    openMenu('dev', 'Storefront aliases');
    choose('RefArch');
    responses.inputBox.push('dev-shop.example.com');
    choose('RefArchGlobal');
    responses.inputBox.push('dev-eu.example.com');
    choose('Done');
    await runPicker();

    expect(readList(dir).sandboxes[0]?.aliases).toEqual({
      RefArch: 'https://dev-shop.example.com',
      RefArchGlobal: 'https://dev-eu.example.com',
    });
  });

  it('shows what is already set against each site', async () => {
    makeWorkspace(
      [
        {
          id: 'dev',
          hostname: 'abcd-001.dx.commercecloud.salesforce.com',
          aliases: { RefArch: 'https://dev-shop.example.com' },
        },
      ],
      ['RefArch', 'RefArchGlobal'],
    );
    activateExtension();

    openMenu('dev', 'Storefront aliases');
    responses.quickPick.push((items: Array<{ label: string; description?: string }>) => {
      const aliased = items.find((item) => item.label === 'RefArch');
      const plain = items.find((item) => item.label === 'RefArchGlobal');
      expect(aliased?.description).toBe('https://dev-shop.example.com');
      expect(plain?.description).toBeUndefined();
      return items.find((item) => item.label.includes('Done'));
    });
    await runPicker();
  });

  it('is removed by blanking the address', async () => {
    const dir = makeWorkspace([aliased[0]], ['RefArch']);
    activateExtension();

    openMenu('dev', 'Storefront aliases');
    choose('RefArch');
    responses.inputBox.push('');
    choose('Done');
    await runPicker();

    expect(readList(dir).sandboxes[0]).not.toHaveProperty('aliases');
  });

  it('offers to add a site when the project has none, rather than dead-ending', async () => {
    const dir = makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
    ]);
    activateExtension();

    openMenu('dev', 'Storefront aliases');
    responses.informationMessage.push('Add a site…');
    choose('Add a site');
    responses.inputBox.push('RefArch');
    responses.inputBox.push('');
    await runPicker();

    expect(shown.informationActions.flat()).toContain('Add a site…');
    expect(readList(dir).sites).toEqual(['RefArch']);
  });

  it('finishes without abandoning anything, because Done is a row', async () => {
    // Escape here would throw away every answer already given in the add-sandbox chain, so
    // it cannot be the way to say "I am finished with aliases".
    const dir = makeWorkspace(
      [{ id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }],
      ['RefArch'],
    );
    activateExtension();

    openMenu('dev', 'Storefront aliases');
    choose('Done');
    await runPicker();

    expect(readList(dir).sandboxes[0]).not.toHaveProperty('aliases');
    expect(shown.errors).toEqual([]);
  });

  it('can still reach an alias whose site was removed from the project', async () => {
    // Otherwise it is unreachable except by hand-editing the file this tool exists to stop
    // you hand-editing.
    const dir = makeWorkspace(
      [
        {
          id: 'dev',
          hostname: 'abcd-001.dx.commercecloud.salesforce.com',
          aliases: { Retired: 'https://old-shop.example.com' },
        },
      ],
      ['RefArch'],
    );
    activateExtension();

    openMenu('dev', 'Storefront aliases');
    choose('Retired');
    responses.inputBox.push('');
    choose('Done');
    await runPicker();

    expect(readList(dir).sandboxes[0]).not.toHaveProperty('aliases');
  });
});

describe('the storefront screen in the picker', () => {
  it('adds a site for every sandbox', async () => {
    const dir = makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
    ]);
    activateExtension();

    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Sites…')),
    );
    choose('Add a site');
    responses.inputBox.push('RefArch');
    responses.inputBox.push('US storefront');
    await runPicker();

    expect(readList(dir).sites).toEqual([{ site: 'RefArch', label: 'US storefront' }]);
  });

  it('removes one', async () => {
    const dir = makeWorkspace(
      [{ id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }],
      ['RefArch', 'RefArchGlobal'],
    );
    activateExtension();

    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Sites…')),
    );
    choose('Remove RefArchGlobal');
    responses.warningMessage.push('Remove');
    await runPicker();

    expect(readList(dir).sites).toEqual(['RefArch']);
  });

  it('confirms a removal, because it lands in a file the team shares', async () => {
    const dir = makeWorkspace(
      [{ id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }],
      ['RefArch', 'RefArchGlobal'],
    );
    activateExtension();

    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Sites…')),
    );
    choose('Remove RefArchGlobal');
    responses.warningMessage.push(undefined); // dismissed
    await runPicker();

    expect(readList(dir).sites).toEqual(['RefArch', 'RefArchGlobal']);
  });

  it('names the sandboxes whose alias a removal would strand', async () => {
    makeWorkspace(
      [
        {
          id: 'dev',
          hostname: 'abcd-001.dx.commercecloud.salesforce.com',
          aliases: { RefArch: 'https://dev-shop.example.com' },
        },
      ],
      ['RefArch'],
    );
    activateExtension();

    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Sites…')),
    );
    choose('Remove RefArch');
    responses.warningMessage.push(undefined);
    await runPicker();

    expect(shown.warnings.join(' ')).toContain('dev');
  });
});
