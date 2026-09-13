import * as path from 'path';
import {
  loadSandboxes,
  projectSandboxListPath,
  resolveActive,
  isOwnStorefront,
  sandboxLabel,
  storefrontsFor,
  userSandboxListPath,
} from '../src/sandboxes';
import { cleanupTempDirs, makeTempDir, writeFile } from './helpers';

afterAll(cleanupTempDirs);

/** Build a home + project pair with the given list contents. */
function setup(options: { user?: unknown; project?: unknown }): {
  homeDir: string;
  projectDir: string;
} {
  const homeDir = makeTempDir('dwjm-home-');
  const projectDir = makeTempDir('dwjm-project-');

  if (options.user !== undefined) {
    writeFile(userSandboxListPath(homeDir), JSON.stringify(options.user, null, 2));
  }
  if (options.project !== undefined) {
    writeFile(projectSandboxListPath(projectDir), JSON.stringify(options.project, null, 2));
  }

  return { homeDir, projectDir };
}

const sandbox = (id: string, hostname: string, extra: Record<string, unknown> = {}) => ({
  id,
  hostname,
  ...extra,
});

describe('R9 — ships empty', () => {
  it('returns an empty list when no files exist', () => {
    const { homeDir, projectDir } = setup({});
    const list = loadSandboxes({ homeDir, projectDir });
    expect(list.sandboxes).toEqual([]);
    expect(list.problems).toEqual([]);
  });

  it('treats a missing project directory as no project list', () => {
    const { homeDir } = setup({ user: { sandboxes: [sandbox('dev', 'abcd-001')] } });
    const list = loadSandboxes({ homeDir });
    expect(list.sandboxes.map((s) => s.id)).toEqual(['dev']);
  });
});

describe('a personal list kept somewhere of the user’s choosing', () => {
  it('reads the list from an explicit path', () => {
    const homeDir = makeTempDir('dwjm-home-');
    const projectDir = makeTempDir('dwjm-project-');
    const chosen = path.join(makeTempDir('dwjm-elsewhere-'), 'my-sandboxes.json');
    writeFile(chosen, JSON.stringify({ sandboxes: [sandbox('chosen', 'abcd-001')] }));

    const list = loadSandboxes({ homeDir, projectDir, userListPath: chosen });
    expect(list.sandboxes.map((s) => s.id)).toEqual(['chosen']);
    expect(list.sandboxes[0]?.source).toBe('user');
  });

  it('takes precedence over the default home location', () => {
    const homeDir = makeTempDir('dwjm-home-');
    writeFile(userSandboxListPath(homeDir), JSON.stringify({ sandboxes: [sandbox('home', 'abcd-001')] }));

    const chosen = path.join(makeTempDir('dwjm-elsewhere-'), 'my-sandboxes.json');
    writeFile(chosen, JSON.stringify({ sandboxes: [sandbox('elsewhere', 'abcd-002')] }));

    const list = loadSandboxes({ homeDir, userListPath: chosen });
    expect(list.sandboxes.map((s) => s.id)).toEqual(['elsewhere']);
  });

  it('is still overridden by the project list on id collision', () => {
    const homeDir = makeTempDir('dwjm-home-');
    const projectDir = makeTempDir('dwjm-project-');
    const chosen = path.join(makeTempDir('dwjm-elsewhere-'), 'my-sandboxes.json');

    writeFile(chosen, JSON.stringify({ sandboxes: [sandbox('dev', 'abcd-001', { label: 'mine' })] }));
    writeFile(
      projectSandboxListPath(projectDir),
      JSON.stringify({ sandboxes: [sandbox('dev', 'abcd-002', { label: 'team' })] }),
    );

    const list = loadSandboxes({ homeDir, projectDir, userListPath: chosen });
    expect(list.sandboxes).toHaveLength(1);
    expect(list.sandboxes[0]?.label).toBe('team');
  });

  it('falls back to the default when the path is blank', () => {
    const homeDir = makeTempDir('dwjm-home-');
    writeFile(userSandboxListPath(homeDir), JSON.stringify({ sandboxes: [sandbox('home', 'abcd-001')] }));

    expect(loadSandboxes({ homeDir, userListPath: '   ' }).sandboxes.map((s) => s.id)).toEqual([
      'home',
    ]);
  });

  it('treats a missing chosen file as an empty list, not an error', () => {
    const list = loadSandboxes({
      homeDir: makeTempDir('dwjm-home-'),
      userListPath: path.join(makeTempDir(), 'never-created.json'),
    });
    expect(list.sandboxes).toEqual([]);
    expect(list.problems).toEqual([]);
  });
});

describe('two-level merge', () => {
  it('project entries win on id collision', () => {
    const { homeDir, projectDir } = setup({
      user: { sandboxes: [sandbox('dev', 'abcd-001', { label: 'user version' })] },
      project: { sandboxes: [sandbox('dev', 'efgh-002', { label: 'project version' })] },
    });

    const list = loadSandboxes({ homeDir, projectDir });

    expect(list.sandboxes).toHaveLength(1);
    expect(list.sandboxes[0]).toMatchObject({
      id: 'dev',
      label: 'project version',
      hostname: 'efgh-002.dx.commercecloud.salesforce.com',
      source: 'project',
    });
  });

  it('keeps personal entries that the project list does not override', () => {
    const { homeDir, projectDir } = setup({
      user: { sandboxes: [sandbox('personal', 'abcd-001'), sandbox('shared', 'abcd-009')] },
      project: { sandboxes: [sandbox('shared', 'efgh-002'), sandbox('qa', 'efgh-003')] },
    });

    const list = loadSandboxes({ homeDir, projectDir });

    // Project entries first, then non-overridden personal ones.
    expect(list.sandboxes.map((s) => s.id)).toEqual(['shared', 'qa', 'personal']);
    expect(list.sandboxes.map((s) => s.source)).toEqual(['project', 'project', 'user']);
  });
});

describe('validation', () => {
  it('normalises hostnames on load', () => {
    const { homeDir, projectDir } = setup({
      project: {
        sandboxes: [
          sandbox('bare', 'abcd-001'),
          sandbox('url', 'https://efgh-002.dx.commercecloud.salesforce.com:443/on/demandware.store/Sites-Site'),
        ],
      },
    });

    const list = loadSandboxes({ homeDir, projectDir });
    expect(list.sandboxes.map((s) => s.hostname)).toEqual([
      'abcd-001.dx.commercecloud.salesforce.com',
      'efgh-002.dx.commercecloud.salesforce.com',
    ]);
  });

  it('defaults protected to false and reports a non-boolean', () => {
    const { homeDir, projectDir } = setup({
      project: {
        sandboxes: [
          sandbox('a', 'abcd-001'),
          sandbox('b', 'abcd-002', { protected: true }),
          sandbox('c', 'abcd-003', { protected: 'yes' }),
        ],
      },
    });

    const list = loadSandboxes({ homeDir, projectDir });
    expect(list.sandboxes.map((s) => s.protected)).toEqual([false, true, false]);
    expect(list.problems).toHaveLength(1);
    expect(list.problems[0]?.message).toMatch(/"protected" must be a boolean/);
  });

  it('reports a bad entry but keeps the good ones', () => {
    const { homeDir, projectDir } = setup({
      project: {
        sandboxes: [
          sandbox('good', 'abcd-001'),
          { id: 'no-host' },
          { hostname: 'abcd-003' },
          sandbox('bad host', 'abcd-004'),
          sandbox('unparseable', 'not-a-host'),
          'nonsense',
          sandbox('also-good', 'abcd-005'),
        ],
      },
    });

    const list = loadSandboxes({ homeDir, projectDir });

    expect(list.sandboxes.map((s) => s.id)).toEqual(['good', 'also-good']);
    expect(list.problems).toHaveLength(5);
    expect(list.problems.map((p) => p.index)).toEqual([1, 2, 3, 4, 5]);
  });

  it('keeps the first of two entries sharing an id in one file', () => {
    const { homeDir, projectDir } = setup({
      project: {
        sandboxes: [
          sandbox('dev', 'abcd-001', { label: 'first' }),
          sandbox('dev', 'abcd-002', { label: 'second' }),
        ],
      },
    });

    const list = loadSandboxes({ homeDir, projectDir });
    expect(list.sandboxes).toHaveLength(1);
    expect(list.sandboxes[0]?.label).toBe('first');
    expect(list.problems[0]?.message).toMatch(/Duplicate id/);
  });

  it('reports malformed JSON without throwing', () => {
    const homeDir = makeTempDir('dwjm-home-');
    const projectDir = makeTempDir('dwjm-project-');
    writeFile(projectSandboxListPath(projectDir), '{ "sandboxes": [ ');

    const list = loadSandboxes({ homeDir, projectDir });
    expect(list.sandboxes).toEqual([]);
    expect(list.problems[0]?.message).toMatch(/not valid JSON/);
  });

  it('reports a missing sandboxes array', () => {
    const { homeDir, projectDir } = setup({ project: { notSandboxes: [] } });
    const list = loadSandboxes({ homeDir, projectDir });
    expect(list.problems[0]?.message).toMatch(/no "sandboxes" array/);
  });

  it('tolerates a BOM in a sandbox list', () => {
    const homeDir = makeTempDir('dwjm-home-');
    const projectDir = makeTempDir('dwjm-project-');
    writeFile(
      projectSandboxListPath(projectDir),
      '\uFEFF' + JSON.stringify({ sandboxes: [sandbox('dev', 'abcd-001')] }),
    );

    const list = loadSandboxes({ homeDir, projectDir });
    expect(list.sandboxes.map((s) => s.id)).toEqual(['dev']);
    expect(list.problems).toEqual([]);
  });
});

describe('resolveActive (R1, A8)', () => {
  const sandboxes = [
    {
      id: 'dev',
      label: 'My dev sandbox',
      hostname: 'abcd-001.dx.commercecloud.salesforce.com',
      protected: false,
      source: 'project' as const,
    },
  ];

  it('matches the current dw.json target to a configured sandbox', () => {
    const active = resolveActive(
      { hostname: 'abcd-001.dx.commercecloud.salesforce.com', 'code-version': 'version1' },
      sandboxes,
    );
    expect(active.sandbox?.id).toBe('dev');
    expect(active.codeVersion).toBe('version1');
  });

  it('still reports a hand-edited hostname that is not in the list', () => {
    const active = resolveActive({ hostname: 'unknown.example.com' }, sandboxes);
    expect(active.hostname).toBe('unknown.example.com');
    expect(active.sandbox).toBeUndefined();
  });

  it('normalises before matching, so a pasted URL still resolves', () => {
    const active = resolveActive(
      { hostname: 'https://abcd-001.dx.commercecloud.salesforce.com/on/demandware.store/Sites-Site' },
      sandboxes,
    );
    expect(active.sandbox?.id).toBe('dev');
  });

  it('returns nothing for a dw.json with no hostname', () => {
    expect(resolveActive({}, sandboxes)).toEqual({});
    expect(resolveActive(undefined, sandboxes)).toEqual({});
  });

  it('does not throw on an unparseable hostname', () => {
    expect(resolveActive({ hostname: 'garbage' }, sandboxes).hostname).toBe('garbage');
  });
});

describe('sandboxLabel', () => {
  const base = { id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com', protected: false, source: 'user' as const };

  it('prefers the label', () => {
    expect(sandboxLabel({ ...base, label: 'My dev sandbox' })).toBe('My dev sandbox');
  });

  it('falls back to the id', () => {
    expect(sandboxLabel(base)).toBe('dev');
  });
});

describe('config paths', () => {
  it('places the user list under ~/.dw-json-manager', () => {
    expect(userSandboxListPath('/home/dev')).toBe(
      path.join('/home/dev', '.dw-json-manager', 'sandboxes.json'),
    );
  });

  it('places the project list next to dw.json', () => {
    expect(projectSandboxListPath('/work/storefront')).toBe(
      path.join('/work/storefront', 'sandboxes.json'),
    );
  });
});

describe('storefronts shared by the whole list', () => {
  it('are declared once and inherited by every sandbox', () => {
    // A project's sites do not change with the box it is deployed to, so asking per instance
    // meant answering the same question once per sandbox — and getting it wrong on the one
    // that was forgotten.
    const { homeDir, projectDir } = setup({
      project: {
        sites: ['RefArch', { site: 'RefArchGlobal', label: 'EU storefront' }],
        sandboxes: [sandbox('dev', 'abcd-001'), sandbox('qa', 'abcd-002')],
      },
    });

    const list = loadSandboxes({ homeDir, projectDir });
    expect(list.sites).toEqual([
      { site: 'RefArch' },
      { site: 'RefArchGlobal', label: 'EU storefront' },
    ]);
    for (const entry of list.sandboxes) {
      expect(storefrontsFor(entry, list.sites)).toEqual(list.sites);
    }
  });

  it('are added to by a sandbox with its own, not replaced', () => {
    // An alias is the case that forces this: dev's own domain has to appear *alongside* the
    // project's site ids, because both are real on dev. Replacing would mean adding an alias
    // silently hid every shared site on that instance.
    const { homeDir, projectDir } = setup({
      project: {
        sites: ['RefArch'],
        sandboxes: [
          sandbox('dev', 'abcd-001'),
          sandbox('qa', 'abcd-002', { sites: ['https://qa-shop.example.com'] }),
        ],
      },
    });

    const list = loadSandboxes({ homeDir, projectDir });
    const [dev, qa] = list.sandboxes;
    expect(storefrontsFor(dev!, list.sites)).toEqual([{ site: 'RefArch' }]);
    expect(storefrontsFor(qa!, list.sites)).toEqual([
      { site: 'https://qa-shop.example.com' },
      { site: 'RefArch' },
    ]);
  });

  it('let a sandbox refine a shared site rather than listing it twice', () => {
    const { homeDir, projectDir } = setup({
      project: {
        sites: [{ site: 'RefArch', label: 'Storefront' }],
        sandboxes: [sandbox('dev', 'abcd-001', { sites: [{ site: 'RefArch', label: 'Dev store' }] })],
      },
    });

    const list = loadSandboxes({ homeDir, projectDir });
    expect(storefrontsFor(list.sandboxes[0]!, list.sites)).toEqual([
      { site: 'RefArch', label: 'Dev store' },
    ]);
  });

  it('knows which of a sandbox’s storefronts are its own', () => {
    const { homeDir, projectDir } = setup({
      project: {
        sites: ['RefArch'],
        sandboxes: [sandbox('qa', 'abcd-002', { sites: ['https://qa-shop.example.com'] })],
      },
    });

    const list = loadSandboxes({ homeDir, projectDir });
    const qa = list.sandboxes[0]!;
    expect(isOwnStorefront(qa, { site: 'https://qa-shop.example.com' })).toBe(true);
    expect(isOwnStorefront(qa, { site: 'RefArch' })).toBe(false);
  });

  it('take the project list over a personal one, like entries do', () => {
    const { homeDir, projectDir } = setup({
      user: { sites: ['Personal'], sandboxes: [sandbox('mine', 'wxyz-009')] },
      project: { sites: ['RefArch'], sandboxes: [sandbox('dev', 'abcd-001')] },
    });

    expect(loadSandboxes({ homeDir, projectDir }).sites).toEqual([{ site: 'RefArch' }]);
  });

  it('fall back to the personal list when the project declares none', () => {
    const { homeDir, projectDir } = setup({
      user: { sites: ['Personal'], sandboxes: [sandbox('mine', 'wxyz-009')] },
      project: { sandboxes: [sandbox('dev', 'abcd-001')] },
    });

    expect(loadSandboxes({ homeDir, projectDir }).sites).toEqual([{ site: 'Personal' }]);
  });

  it('reports a malformed entry without quoting it', () => {
    const { homeDir, projectDir } = setup({
      project: { sites: ['RefArch', 42], sandboxes: [sandbox('dev', 'abcd-001')] },
    });

    const list = loadSandboxes({ homeDir, projectDir });
    expect(list.sites).toEqual([{ site: 'RefArch' }]);
    expect(list.problems).toHaveLength(1);
    expect(list.problems[0]?.message).not.toContain('42');
  });
});

describe('storefronts on a sandbox', () => {
  it('keeps a list of site ids and aliases as given', () => {
    // Not resolved to URLs here: a site id means nothing without the hostname, and the entry
    // is allowed to change hostname later.
    const { homeDir, projectDir } = setup({
      project: {
        sandboxes: [
          sandbox('dev', 'abcd-001', { sites: ['RefArch', 'https://shop.example.com'] }),
        ],
      },
    });

    expect(loadSandboxes({ homeDir, projectDir }).sandboxes[0]?.sites).toEqual([
      { site: 'RefArch' },
      { site: 'https://shop.example.com' },
    ]);
  });

  it('accepts a named storefront and keeps the name', () => {
    // `RefArchGlobal` says little; "EU storefront" says what you are opening.
    const { homeDir, projectDir } = setup({
      project: {
        sandboxes: [
          sandbox('dev', 'abcd-001', {
            sites: [{ site: 'RefArchGlobal', label: 'EU storefront' }, 'RefArch'],
          }),
        ],
      },
    });

    expect(loadSandboxes({ homeDir, projectDir }).sandboxes[0]?.sites).toEqual([
      { site: 'RefArchGlobal', label: 'EU storefront' },
      { site: 'RefArch' },
    ]);
  });

  it('is absent when not configured', () => {
    const { homeDir, projectDir } = setup({
      project: { sandboxes: [sandbox('dev', 'abcd-001')] },
    });
    expect(loadSandboxes({ homeDir, projectDir }).sandboxes[0]?.sites).toBeUndefined();
  });

  it('drops a bad entry but keeps the sandbox', () => {
    // A typo in one storefront should not cost the ability to switch to the instance.
    const { homeDir, projectDir } = setup({
      project: { sandboxes: [sandbox('dev', 'abcd-001', { sites: ['RefArch', 42, ''] })] },
    });

    const list = loadSandboxes({ homeDir, projectDir });
    expect(list.sandboxes).toHaveLength(1);
    expect(list.sandboxes[0]?.sites).toEqual([{ site: 'RefArch' }]);
    expect(list.problems).toHaveLength(2);
  });

  it('reports a non-array and ignores it', () => {
    const { homeDir, projectDir } = setup({
      project: { sandboxes: [sandbox('dev', 'abcd-001', { sites: 'RefArch' })] },
    });

    const list = loadSandboxes({ homeDir, projectDir });
    expect(list.sandboxes[0]?.sites).toBeUndefined();
    expect(list.problems[0]?.message).toMatch(/"sites" must be an array/);
  });
});
