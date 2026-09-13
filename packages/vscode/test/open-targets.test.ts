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
  sandboxes: Array<{ id: string; sites?: Array<string | { site: string; label?: string }> }>;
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

/** Walk the add flow: kind, value, then the optional name (blank skips it). */
function enterStorefront(kind: 'Site id' | 'Full URL', value: string, label = ''): void {
  responses.quickPick.push((items: Array<{ label: string }>) =>
    items.find((item) => item.label.includes(kind)),
  );
  responses.inputBox.push(value);
  responses.inputBox.push(label);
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
  it('asks once, opens it, and saves it for every sandbox', async () => {
    // Saved without a confirmation: choosing to add a storefront *is* the answer to "keep
    // this?", and the toast that used to ask sat in the corner where it was ignored. Saved
    // to the shared list, because a project's sites do not change with the box.
    const dir = makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
      { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com' },
    ]);
    activateExtension();

    openMenu('dev', 'Open storefront');
    enterStorefront('Site id', 'RefArch');
    await runPicker();

    expect(shown.openedExternal.join(' ')).toContain('Sites-RefArch-Site');

    const list = readList(dir);
    expect(list.sites).toEqual(['RefArch']);
    // The entry itself is untouched, so every sandbox in the list inherits it.
    expect(list.sandboxes[0]?.sites).toBeUndefined();
    expect(list.sandboxes[1]?.sites).toBeUndefined();
  });

  it('asks nobody to confirm, so nothing is left unsaved by a missed toast', async () => {
    const dir = makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
    ]);
    activateExtension();

    openMenu('dev', 'Open storefront');
    enterStorefront('Site id', 'RefArch');
    await runPicker();

    // No information message offered a choice at all.
    expect(shown.informationActions.flat()).toEqual([]);
    expect(readList(dir).sites).toEqual(['RefArch']);
  });

  it('keeps a name when one is given', async () => {
    const dir = makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
    ]);
    activateExtension();

    openMenu('dev', 'Open storefront');
    enterStorefront('Site id', 'RefArchGlobal', 'EU storefront');
    await runPicker();

    expect(readList(dir).sites).toEqual([{ site: 'RefArchGlobal', label: 'EU storefront' }]);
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

  it('saves a URL to that sandbox alone, because an alias is one host', async () => {
    // The two branches validate differently and are stored differently, so each needs its
    // own path exercised. A shared alias would make the qa row open production.
    const dir = makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
      { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com' },
    ]);
    activateExtension();

    openMenu('dev', 'Open storefront');
    enterStorefront('Full URL', 'https://dev-shop.example.com', 'Dev storefront');
    await runPicker();

    expect(shown.openedExternal.join(' ')).toBe('https://dev-shop.example.com');

    const list = readList(dir);
    expect(list.sites).toBeUndefined();
    expect(list.sandboxes[0]?.sites).toEqual([
      { site: 'https://dev-shop.example.com', label: 'Dev storefront' },
    ]);
    // qa is untouched, so its row cannot open dev's domain.
    expect(list.sandboxes[1]?.sites).toBeUndefined();
  });

  it('still shows the shared site ids on a sandbox that has its own alias', async () => {
    const dir = makeWorkspace(
      [
        {
          id: 'dev',
          hostname: 'abcd-001.dx.commercecloud.salesforce.com',
          sites: ['https://dev-shop.example.com'],
        },
      ],
      ['RefArch'],
    );
    activateExtension();

    openMenu('dev', 'Open storefront');
    responses.quickPick.push((items: Array<{ label: string; description?: string }>) =>
      items.find((item) => item.label.includes('RefArch')),
    );
    await runPicker();

    // Both are offered; adding the alias did not hide the project's sites.
    expect(shown.openedExternal.join(' ')).toContain('Sites-RefArch-Site');
    expect(readList(dir).sandboxes[0]?.sites).toEqual(['https://dev-shop.example.com']);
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

    expect(shown.information.join(' ')).toContain('already on this list');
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

    // A site id joins the shared list: it means the same thing on every instance.
    const list = readList(dir);
    expect(list.sites).toEqual(['RefArchUK']);
    expect(list.sandboxes[0]?.sites).toEqual(['RefArch', 'RefArchGlobal']);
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

    expect(shown.information.join(' ')).toContain('already on this list');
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

describe('storefronts are the project\u2019s, not the instance\u2019s', () => {
  it('shows a shared storefront on every sandbox without copying it onto them', async () => {
    // The complaint this answers: having to declare the same sites once per sandbox.
    const dir = makeWorkspace(
      [
        { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
        { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com' },
      ],
      ['RefArch'],
    );
    activateExtension();

    // A sandbox that declares nothing still opens the shared one, straight away.
    openMenu('qa', 'Open storefront');
    await runPicker();

    expect(shown.openedExternal.join(' ')).toContain('abcd-002');
    expect(shown.openedExternal.join(' ')).toContain('Sites-RefArch-Site');
    expect(readList(dir).sandboxes[1]?.sites).toBeUndefined();
  });

  it('is managed from the picker, not from a sandbox row', async () => {
    // A list-wide action on a per-sandbox row would misrepresent what it does — the same
    // reason the password key sits in the title bar rather than on an entry.
    const dir = makeWorkspace(
      [{ id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }],
      ['RefArch'],
    );
    activateExtension();

    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Storefronts…')),
    );
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Add a storefront')),
    );
    enterStorefront('Site id', 'RefArchGlobal', 'EU storefront');
    await runPicker();

    expect(readList(dir).sites).toEqual([
      'RefArch',
      { site: 'RefArchGlobal', label: 'EU storefront' },
    ]);
  });

  it('removes a shared one from the same place', async () => {
    const dir = makeWorkspace(
      [{ id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }],
      ['RefArch', 'RefArchGlobal'],
    );
    activateExtension();

    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Storefronts…')),
    );
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Remove RefArchGlobal')),
    );
    await runPicker();

    expect(readList(dir).sites).toEqual(['RefArch']);
  });

  it('keeps opening on the row, because that part really is per-sandbox', async () => {
    const dir = makeWorkspace(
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
    expect(readList(dir).sites).toEqual(['RefArch']);
  });

  it('gives one sandbox its own list through the pencil, leaving the rest inheriting', async () => {
    // The escape hatch: somebody trying a new site on one box.
    const dir = makeWorkspace(
      [
        { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
        { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com' },
      ],
      ['RefArch'],
    );
    activateExtension();

    // Pencil on the qa row, then the Storefronts field.
    responses.quickPickItemButton.push((items: Array<{ label: string; buttons?: unknown[] }>) => {
      const item = items.find((entry) => entry.label.includes('qa'));
      return { item, button: item?.buttons?.[0] };
    });
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label === 'Storefronts'),
    );
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Add a storefront')),
    );
    enterStorefront('Site id', 'NewSite');
    await runPicker();

    const list = readList(dir);
    expect(list.sites).toEqual(['RefArch']);
    expect(list.sandboxes[1]?.sites).toEqual(['NewSite']);
    expect(list.sandboxes[0]?.sites).toBeUndefined();
  });

  it('drops a sandbox’s own storefronts, leaving the shared ones', async () => {
    const dir = makeWorkspace(
      [
        {
          id: 'dev',
          hostname: 'abcd-001.dx.commercecloud.salesforce.com',
          sites: ['OnlyHere'],
        },
      ],
      ['RefArch'],
    );
    activateExtension();

    responses.quickPickItemButton.push((items: Array<{ label: string; buttons?: unknown[] }>) => {
      const item = items.find((entry) => entry.label.includes('dev'));
      return { item, button: item?.buttons?.[0] };
    });
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label === 'Storefronts'),
    );
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Remove all of this sandbox')),
    );
    await runPicker();

    const list = readList(dir);
    expect(list.sandboxes[0]?.sites).toBeUndefined();
    expect(list.sites).toEqual(['RefArch']);
  });
});

describe('a storefront is written where the prompt said it would be', () => {
  // Three screens add storefronts and each used to decide the destination for itself, so two
  // of them contradicted the text the user had just read.

  it('does not let the shared screen put one instance’s domain on every row', async () => {
    // The failure this prevents: qa's row opening production.
    const dir = makeWorkspace([
      { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
      { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com' },
    ]);
    activateExtension();

    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Storefronts…')),
    );
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Add a storefront')),
    );
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Full URL')),
    );
    responses.inputBox.push('https://dev-shop.example.com');
    // It asks which instance the address belongs to, rather than assuming every one.
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('dev')),
    );
    responses.inputBox.push('');
    await runPicker();

    const list = readList(dir);
    expect(list.sites).toBeUndefined();
    expect(list.sandboxes[0]?.sites).toEqual(['https://dev-shop.example.com']);
    expect(list.sandboxes[1]?.sites).toBeUndefined();
  });

  it('keeps a site id added from the pencil on that sandbox, and says so', async () => {
    // The pencil edits one entry, so everything added there belongs to it — including a site
    // id. Previously the row promised "saved for every sandbox" and wrote it to the entry.
    const dir = makeWorkspace(
      [
        { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' },
        { id: 'qa', hostname: 'abcd-002.dx.commercecloud.salesforce.com' },
      ],
      ['RefArch'],
    );
    activateExtension();

    responses.quickPickItemButton.push((items: Array<{ label: string; buttons?: unknown[] }>) => {
      const item = items.find((entry) => entry.label.includes('dev'));
      return { item, button: item?.buttons?.[0] };
    });
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label === 'Storefronts'),
    );
    responses.quickPick.push((items: Array<{ label: string; detail?: string }>) => {
      const add = items.find((item) => item.label.includes('Add a storefront'));
      // The row says where it will go, and it is this sandbox.
      expect(add?.detail).toContain('dev');
      return add;
    });
    responses.quickPick.push((items: Array<{ label: string; detail?: string }>) => {
      const siteId = items.find((item) => item.label.includes('Site id'));
      expect(siteId?.detail).toContain('dev');
      expect(siteId?.detail).not.toContain('every sandbox');
      return siteId;
    });
    responses.inputBox.push('OnlyHere');
    responses.inputBox.push('');
    await runPicker();

    const list = readList(dir);
    expect(list.sites).toEqual(['RefArch']);
    expect(list.sandboxes[0]?.sites).toEqual(['OnlyHere']);
  });

  it('writes shared storefronts to the file they were read from', async () => {
    // Picking the file from a sandbox row wrote the team's list into a personal file, where
    // the project list then shadowed it forever — the write vanished with no error.
    const dir = makeWorkspace(
      [{ id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }],
      ['RefArch', 'RefArchGlobal'],
    );
    activateExtension();

    openMenu('dev', 'Open storefront');
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Add a storefront')),
    );
    enterStorefront('Site id', 'RefArchUK');
    await runPicker();

    // Back in the same file, and readable again.
    expect(readList(dir).sites).toEqual(['RefArch', 'RefArchGlobal', 'RefArchUK']);
  });
});
