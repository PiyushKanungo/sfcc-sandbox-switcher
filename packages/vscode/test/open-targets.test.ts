/**
 * Opening Business Manager, the logs, and a storefront.
 *
 * The first two are derivable from the hostname and need no configuration. The third is the
 * interesting one: an instance hosts however many sites a project defines, their ids are not
 * discoverable without an authenticated API call this tool does not make, and a site may also
 * be reached through an alias on a completely different domain. So the site is declared, in
 * whichever of those two forms the developer actually has.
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

function makeWorkspace(sandboxes: unknown): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-open-'));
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

/** Choose "Site id" or "Full URL" at the kind step, then supply the value. */
function enterStorefront(kind: 'Site id' | 'Full URL', value: string): void {
  responses.quickPick.push((items: Array<{ label: string }>) =>
    items.find((item) => item.label.includes(kind)),
  );
  responses.inputBox.push(value);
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

describe('logs', () => {
  it('open the WebDAV log directory for that instance', async () => {
    makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
      { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com' },
    ]);
    activateExtension();

    openMenu('qa', 'Open logs');
    await runPicker();

    const opened = shown.openedExternal.join(' ');
    expect(opened).toContain('abcd-002.dx.commercecloud.salesforce.com');
    expect(opened).toContain('/on/demandware.servlet/webdav/Sites/Logs/');
  });

  it('need no configuration, since the path is the same on every instance', async () => {
    makeWorkspace([{ id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }]);
    activateExtension();

    openMenu('dev', 'Open logs');
    await runPicker();

    expect(shown.openedExternal).toHaveLength(1);
    // Nothing was asked for.
    expect(responses.inputBox).toHaveLength(0);
  });
});

describe('a storefront that is already configured', () => {
  it('opens straight away when there is exactly one', async () => {
    makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com', sites: ['RefArch'] },
    ]);
    activateExtension();

    openMenu('dev', 'Open storefront');
    await runPicker();

    expect(shown.openedExternal.join(' ')).toContain(
      'https://abcd-001.dx.commercecloud.salesforce.com/on/demandware.store/Sites-RefArch-Site/',
    );
  });

  it('asks which one when the instance hosts several', async () => {
    // The case that makes this different from Business Manager: one instance, many sites.
    makeWorkspace([
      {
        id: 'dev',
        hostname: 'abcd-001.dx.commercecloud.salesforce.com',
        sites: ['RefArch', 'RefArchGlobal'],
      },
    ]);
    activateExtension();

    openMenu('dev', 'Open storefront');
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('RefArchGlobal')),
    );
    await runPicker();

    expect(shown.openedExternal.join(' ')).toContain('Sites-RefArchGlobal-Site');
  });

  it('uses an alias verbatim rather than building a path', async () => {
    // A site behind a custom domain is not reachable by assembling the generic path, so a
    // full URL is taken as given.
    makeWorkspace([
      {
        id: 'dev',
        hostname: 'abcd-001.dx.commercecloud.salesforce.com',
        sites: ['https://shop.example.com'],
      },
    ]);
    activateExtension();

    openMenu('dev', 'Open storefront');
    await runPicker();

    const opened = shown.openedExternal.join(' ');
    expect(opened).toBe('https://shop.example.com');
    expect(opened).not.toContain('demandware.store');
  });
});

describe('a storefront that is not configured yet', () => {
  it('asks, opens it, and offers to remember it', async () => {
    const dir = makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
    ]);
    activateExtension();

    openMenu('dev', 'Open storefront');
    enterStorefront('Site id', 'RefArch');
    responses.informationMessage.push('Save it');
    await runPicker();

    expect(shown.openedExternal.join(' ')).toContain('Sites-RefArch-Site');

    const list = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<{ id: string; sites?: string[] }>;
    };
    expect(list.sandboxes[0]?.sites).toEqual(['RefArch']);
  });

  it('saves nothing when the offer is declined', async () => {
    const dir = makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
    ]);
    activateExtension();
    const before = fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8');

    openMenu('dev', 'Open storefront');
    enterStorefront('Site id', 'RefArch');
    responses.informationMessage.push('Not now');
    await runPicker();

    // It still opened.
    expect(shown.openedExternal.join(' ')).toContain('Sites-RefArch-Site');
    expect(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')).toBe(before);
  });

  it('opens nothing when the kind step is dismissed', async () => {
    makeWorkspace([{ id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }]);
    activateExtension();

    openMenu('dev', 'Open storefront');
    responses.quickPick.push(undefined);
    await runPicker();

    expect(shown.openedExternal).toEqual([]);
  });

  it('opens nothing when the value step is dismissed', async () => {
    makeWorkspace([{ id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }]);
    activateExtension();

    openMenu('dev', 'Open storefront');
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Site id')),
    );
    responses.inputBox.push(undefined);
    await runPicker();

    expect(shown.openedExternal).toEqual([]);
  });

  it('takes a URL through the URL branch', async () => {
    // The two branches validate differently, so each needs its own path exercised.
    const dir = makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
    ]);
    activateExtension();

    openMenu('dev', 'Open storefront');
    enterStorefront('Full URL', 'https://shop.example.com');
    responses.informationMessage.push('Save it');
    await runPicker();

    expect(shown.openedExternal.join(' ')).toBe('https://shop.example.com');

    const list = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<{ sites?: string[] }>;
    };
    expect(list.sandboxes[0]?.sites).toEqual(['https://shop.example.com']);
  });

  it('appends to the sites already there rather than replacing them', async () => {
    const dir = makeWorkspace([
      {
        id: 'dev',
        hostname: 'abcd-001.dx.commercecloud.salesforce.com',
        sites: ['RefArch', 'RefArchGlobal'],
      },
    ]);
    activateExtension();

    // Three sites means the picker; choosing one of them does not offer to save anything.
    openMenu('dev', 'Open storefront');
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('RefArch ')) ?? items[0],
    );
    await runPicker();

    const list = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<{ sites?: string[] }>;
    };
    expect(list.sandboxes[0]?.sites).toEqual(['RefArch', 'RefArchGlobal']);
  });
});

describe('opening anything never switches sandbox', () => {
  it('leaves dw.json alone', async () => {
    const dir = makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
      { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com', sites: ['RefArch'] },
    ]);
    activateExtension();
    const before = fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');

    openMenu('qa', 'Open storefront');
    await runPicker();

    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toBe(before);
    // And it opened the row's instance, not the active one.
    expect(shown.openedExternal.join(' ')).toContain('abcd-002');
  });
});

describe('editing storefronts', () => {
  // A list is managed rather than retyped: a text box of comma-separated values would turn
  // removing one into an editing exercise, and there was previously no way to remove one at
  // all short of opening the JSON.

  /** Open the edit fields for a row, then choose Storefronts. */
  function editStorefronts(id: string): void {
    responses.quickPickItemButton.push((items: Array<{ label: string; buttons?: unknown[] }>) => {
      const item = items.find((entry) => entry.label.includes(id));
      return { item, button: item?.buttons?.[0] };
    });
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label === 'Storefronts'),
    );
  }

  it('adds one to a sandbox that has none', async () => {
    const dir = makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
    ]);
    activateExtension();

    editStorefronts('dev');
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Add a storefront')),
    );
    enterStorefront('Site id', 'RefArch');
    await runPicker();

    const list = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<{ sites?: string[] }>;
    };
    expect(list.sandboxes[0]?.sites).toEqual(['RefArch']);
  });

  it('removes one and keeps the rest', async () => {
    const dir = makeWorkspace([
      {
        id: 'dev',
        hostname: 'abcd-001.dx.commercecloud.salesforce.com',
        sites: ['RefArch', 'RefArchGlobal'],
      },
    ]);
    activateExtension();

    editStorefronts('dev');
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Remove RefArchGlobal')),
    );
    await runPicker();

    const list = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<{ sites?: string[] }>;
    };
    expect(list.sandboxes[0]?.sites).toEqual(['RefArch']);
  });

  it('drops the field entirely when the last one is removed', async () => {
    // Rather than leaving "sites": [] behind, which reads as a deliberate empty list.
    const dir = makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com', sites: ['RefArch'] },
    ]);
    activateExtension();

    editStorefronts('dev');
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Remove RefArch')),
    );
    await runPicker();

    const raw = fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8');
    expect(raw).not.toContain('sites');
  });

  it('refuses to add the same storefront twice', async () => {
    const dir = makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com', sites: ['RefArch'] },
    ]);
    activateExtension();
    const before = fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8');

    editStorefronts('dev');
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Add a storefront')),
    );
    enterStorefront('Site id', 'RefArch');
    await runPicker();

    expect(shown.information.join(' ')).toContain('already on this sandbox');
    expect(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')).toBe(before);
  });

  it('changes nothing when the manage menu is dismissed', async () => {
    const dir = makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com', sites: ['RefArch'] },
    ]);
    activateExtension();
    const before = fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8');

    editStorefronts('dev');
    responses.quickPick.push(undefined);
    await runPicker();

    expect(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')).toBe(before);
  });
});

describe('adding a storefront from the picker', () => {
  // With sites already configured the picker used to offer only a choice between them, so
  // adding another meant leaving and going through the pencil. The sandbox picker keeps its
  // own "Add…" at the bottom of the list; this one now matches.

  const TWO_SITES = [
    {
      id: 'dev',
      hostname: 'abcd-001.dx.commercecloud.salesforce.com',
      sites: ['RefArch', 'RefArchGlobal'],
    },
  ];

  it('offers an Add row alongside the configured ones', async () => {
    makeWorkspace(TWO_SITES);
    activateExtension();

    openMenu('dev', 'Open storefront');
    responses.quickPick.push((items: Array<{ label: string }>) => {
      expect(items.map((item) => item.label)).toEqual([
        'RefArch',
        'RefArchGlobal',
        '$(add) Add a storefront…',
      ]);
      return undefined;
    });
    await runPicker();

    expect(shown.openedExternal).toEqual([]);
  });

  it('saves the new one and opens it, without asking twice', async () => {
    // Choosing "Add" already answers "do you want to keep this?".
    const dir = makeWorkspace(TWO_SITES);
    activateExtension();

    openMenu('dev', 'Open storefront');
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Add a storefront')),
    );
    enterStorefront('Site id', 'RefArchUK');
    await runPicker();

    expect(shown.openedExternal.join(' ')).toContain('Sites-RefArchUK-Site');

    const list = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<{ sites?: string[] }>;
    };
    expect(list.sandboxes[0]?.sites).toEqual(['RefArch', 'RefArchGlobal', 'RefArchUK']);
    // No "remember this?" prompt was shown.
    expect(shown.information.join(' ')).not.toContain('Remember this storefront');
  });

  it('refuses a duplicate rather than listing it twice', async () => {
    const dir = makeWorkspace(TWO_SITES);
    activateExtension();
    const before = fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8');

    openMenu('dev', 'Open storefront');
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Add a storefront')),
    );
    enterStorefront('Site id', 'RefArch');
    await runPicker();

    expect(shown.information.join(' ')).toContain('already on this sandbox');
    expect(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')).toBe(before);
  });

  it('changes nothing when the add is abandoned', async () => {
    const dir = makeWorkspace(TWO_SITES);
    activateExtension();
    const before = fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8');

    openMenu('dev', 'Open storefront');
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Add a storefront')),
    );
    responses.quickPick.push(undefined); // dismissed at the kind step
    await runPicker();

    expect(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')).toBe(before);
    expect(shown.openedExternal).toEqual([]);
  });
});
