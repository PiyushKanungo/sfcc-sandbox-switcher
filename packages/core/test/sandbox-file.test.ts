/**
 * R5 — add and remove sandboxes without hand-editing JSON.
 *
 * `sandboxes.json` is usually committed and shared, so these edits carry the same
 * obligation as `dw.json`: touch one element, leave a teammate's formatting and comments
 * intact.
 */

import * as fs from 'fs';
import * as path from 'path';
import {
  addSandbox,
  removeSandbox,
  setSharedStorefronts,
  updateSandbox,
} from '../src/sandbox-file';
import { loadSandboxListFile } from '../src/sandboxes';
import { cleanupTempDirs, makeTempDir } from './helpers';

afterAll(cleanupTempDirs);

const listPath = (): string => path.join(makeTempDir(), 'sandboxes.json');

describe('addSandbox', () => {
  it('creates the file when it does not exist', () => {
    const file = listPath();
    addSandbox(file, { id: 'dev', hostname: 'abcd-001' });

    const list = loadSandboxListFile(file, 'project');
    expect(list.problems).toEqual([]);
    expect(list.sandboxes[0]).toMatchObject({
      id: 'dev',
      hostname: 'abcd-001.dx.commercecloud.salesforce.com',
    });
  });

  it('normalises the hostname before storing it', () => {
    const file = listPath();
    addSandbox(file, {
      id: 'dev',
      hostname: 'https://abcd-001.dx.commercecloud.salesforce.com:443/on/demandware.store/Sites-Site',
    });

    expect(fs.readFileSync(file, 'utf8')).toContain(
      '"hostname": "abcd-001.dx.commercecloud.salesforce.com"',
    );
  });

  it('writes only the fields that were set', () => {
    const file = listPath();
    addSandbox(file, { id: 'dev', hostname: 'abcd-001' });

    const contents = fs.readFileSync(file, 'utf8');
    expect(contents).not.toContain('label');
    expect(contents).not.toContain('username');
    // `protected: false` is the default, so it is not worth writing.
    expect(contents).not.toContain('protected');
  });

  it('writes every field that was set', () => {
    const file = listPath();
    addSandbox(file, {
      id: 'integration',
      label: 'Shared integration',
      hostname: 'abcd-002',
      codeVersion: 'version1',
      username: 'first.last@example.com',
      protected: true,
    });

    const entry = loadSandboxListFile(file, 'project').sandboxes[0];
    expect(entry).toMatchObject({
      id: 'integration',
      label: 'Shared integration',
      hostname: 'abcd-002.dx.commercecloud.salesforce.com',
      codeVersion: 'version1',
      username: 'first.last@example.com',
      protected: true,
    });
  });

  it('appends to an existing list', () => {
    const file = listPath();
    addSandbox(file, { id: 'dev', hostname: 'abcd-001' });
    addSandbox(file, { id: 'qa', hostname: 'abcd-002' });

    expect(loadSandboxListFile(file, 'project').sandboxes.map((s) => s.id)).toEqual(['dev', 'qa']);
  });

  it('refuses a duplicate id rather than overwriting', () => {
    const file = listPath();
    addSandbox(file, { id: 'dev', hostname: 'abcd-001' });

    expect(() => addSandbox(file, { id: 'dev', hostname: 'abcd-002' })).toThrow(/already in this list/);
    expect(loadSandboxListFile(file, 'project').sandboxes[0]?.hostname).toBe(
      'abcd-001.dx.commercecloud.salesforce.com',
    );
  });

  it('rejects an unusable hostname before touching the file', () => {
    const file = listPath();
    expect(() => addSandbox(file, { id: 'dev', hostname: 'nonsense' })).toThrow();
    expect(fs.existsSync(file)).toBe(false);
  });

  it("preserves a teammate's comments and formatting", () => {
    const file = listPath();
    const original = [
      '{',
      '\t// Shared team sandboxes. Ask before changing.',
      '\t"sandboxes": [',
      '\t\t{ "id": "dev", "hostname": "abcd-001.dx.commercecloud.salesforce.com" }',
      '\t]',
      '}',
      '',
    ].join('\n');
    fs.writeFileSync(file, original, 'utf8');

    addSandbox(file, { id: 'qa', hostname: 'abcd-002' });

    const contents = fs.readFileSync(file, 'utf8');
    expect(contents).toContain('// Shared team sandboxes. Ask before changing.');
    expect(contents).toContain('\t"sandboxes"');

    // The claim in this test's name, actually asserted: the entry nobody touched is still
    // byte-for-byte what it was. Checking only the comment let a reflow through that turned
    // "add one sandbox" into a diff across every line of a committed file.
    expect(contents).toContain(
      '\t\t{ "id": "dev", "hostname": "abcd-001.dx.commercecloud.salesforce.com" },',
    );
    // And the new entry matches its neighbours rather than arriving in another style.
    expect(contents).toContain(
      '\t\t{ "id": "qa", "hostname": "abcd-002.dx.commercecloud.salesforce.com" }',
    );
    expect(loadSandboxListFile(file, 'project').sandboxes.map((s) => s.id)).toEqual(['dev', 'qa']);
  });

  it('keeps an expanded list expanded', () => {
    const file = listPath();
    const original = [
      '{',
      '  "sandboxes": [',
      '    {',
      '      "id": "dev",',
      '      "hostname": "abcd-001.dx.commercecloud.salesforce.com"',
      '    }',
      '  ]',
      '}',
      '',
    ].join('\n');
    fs.writeFileSync(file, original, 'utf8');

    addSandbox(file, { id: 'qa', hostname: 'abcd-002' });

    const contents = fs.readFileSync(file, 'utf8');
    // Everything up to the entry that was there stays exactly as written.
    expect(contents.startsWith(original.slice(0, original.indexOf('\n  ]')))).toBe(true);
    expect(loadSandboxListFile(file, 'project').sandboxes.map((s) => s.id)).toEqual(['dev', 'qa']);
  });

  it('preserves CRLF in a list file', () => {
    const file = listPath();
    fs.writeFileSync(
      file,
      '{\r\n  "sandboxes": [\r\n    { "id": "dev", "hostname": "abcd-001" }\r\n  ]\r\n}\r\n',
      'utf8',
    );

    addSandbox(file, { id: 'qa', hostname: 'abcd-002' });

    expect(fs.readFileSync(file, 'utf8')).not.toMatch(/[^\r]\n/);
  });

  it('writes no byte-order mark', () => {
    const file = listPath();
    addSandbox(file, { id: 'dev', hostname: 'abcd-001' });
    expect(fs.readFileSync(file)[0]).toBe(0x7b);
  });
});

describe('updateSandbox', () => {
  const seeded = (): string => {
    const file = listPath();
    addSandbox(file, {
      id: 'dev',
      label: 'My dev sandbox',
      hostname: 'abcd-001',
      codeVersion: 'version1',
      username: 'first.last@example.com',
    });
    addSandbox(file, { id: 'qa', hostname: 'abcd-002' });
    return file;
  };

  it('changes one field and leaves the rest alone', () => {
    const file = seeded();
    expect(updateSandbox(file, 'dev', { codeVersion: 'version2' })).toBe(true);

    const entry = loadSandboxListFile(file, 'project').sandboxes[0];
    expect(entry).toMatchObject({
      id: 'dev',
      label: 'My dev sandbox',
      hostname: 'abcd-001.dx.commercecloud.salesforce.com',
      codeVersion: 'version2',
      username: 'first.last@example.com',
    });
  });

  it('does not disturb the other entries', () => {
    const file = seeded();
    updateSandbox(file, 'dev', { label: 'Renamed' });

    const list = loadSandboxListFile(file, 'project');
    expect(list.sandboxes.map((s) => s.id)).toEqual(['dev', 'qa']);
    expect(list.sandboxes[1]).toMatchObject({
      id: 'qa',
      hostname: 'abcd-002.dx.commercecloud.salesforce.com',
    });
  });

  it('normalises a new hostname', () => {
    const file = seeded();
    updateSandbox(file, 'dev', { hostname: 'https://efgh-009.dx.commercecloud.salesforce.com/on/x' });

    expect(loadSandboxListFile(file, 'project').sandboxes[0]?.hostname).toBe(
      'efgh-009.dx.commercecloud.salesforce.com',
    );
  });

  it('clears an optional field when given null', () => {
    // Without this there would be no way to un-set a code version once one was given.
    const file = seeded();
    updateSandbox(file, 'dev', { codeVersion: null });

    const entry = loadSandboxListFile(file, 'project').sandboxes[0];
    expect(entry?.codeVersion).toBeUndefined();
    expect(entry?.label).toBe('My dev sandbox');
    expect(fs.readFileSync(file, 'utf8')).not.toContain('codeVersion');
  });

  it('adds a field that was not there before', () => {
    const file = seeded();
    updateSandbox(file, 'qa', { codeVersion: 'version3', protected: true });

    expect(loadSandboxListFile(file, 'project').sandboxes[1]).toMatchObject({
      id: 'qa',
      codeVersion: 'version3',
      protected: true,
    });
  });

  it('changes several fields at once', () => {
    const file = seeded();
    updateSandbox(file, 'dev', {
      label: 'Renamed',
      codeVersion: 'version9',
      protected: true,
    });

    expect(loadSandboxListFile(file, 'project').sandboxes[0]).toMatchObject({
      label: 'Renamed',
      codeVersion: 'version9',
      protected: true,
    });
  });

  it('leaves omitted fields untouched', () => {
    const file = seeded();
    updateSandbox(file, 'dev', {});

    expect(loadSandboxListFile(file, 'project').sandboxes[0]).toMatchObject({
      label: 'My dev sandbox',
      codeVersion: 'version1',
    });
  });

  it('reports when the id is not present', () => {
    expect(updateSandbox(seeded(), 'nope', { label: 'x' })).toBe(false);
  });

  it('reports false for a file that does not exist', () => {
    expect(updateSandbox(listPath(), 'dev', { label: 'x' })).toBe(false);
  });

  it('rejects an unusable hostname without writing', () => {
    const file = seeded();
    const before = fs.readFileSync(file, 'utf8');
    expect(() => updateSandbox(file, 'dev', { hostname: 'nonsense' })).toThrow();
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
  });

  it("preserves a teammate's comments", () => {
    const file = listPath();
    fs.writeFileSync(
      file,
      [
        '{',
        '  // Shared team sandboxes',
        '  "sandboxes": [',
        '    { "id": "dev", "hostname": "abcd-001.dx.commercecloud.salesforce.com" }',
        '  ]',
        '}',
        '',
      ].join('\n'),
      'utf8',
    );

    updateSandbox(file, 'dev', { codeVersion: 'version2' });

    const contents = fs.readFileSync(file, 'utf8');
    expect(contents).toContain('// Shared team sandboxes');
    expect(loadSandboxListFile(file, 'project').sandboxes[0]?.codeVersion).toBe('version2');
  });
});

describe('removeSandbox', () => {
  it('removes by id and reports that it did', () => {
    const file = listPath();
    addSandbox(file, { id: 'dev', hostname: 'abcd-001' });
    addSandbox(file, { id: 'qa', hostname: 'abcd-002' });

    expect(removeSandbox(file, 'dev')).toBe(true);
    expect(loadSandboxListFile(file, 'project').sandboxes.map((s) => s.id)).toEqual(['qa']);
  });

  it('reports when the id was not there', () => {
    const file = listPath();
    addSandbox(file, { id: 'dev', hostname: 'abcd-001' });
    expect(removeSandbox(file, 'nope')).toBe(false);
  });

  it('reports false for a file that does not exist', () => {
    expect(removeSandbox(listPath(), 'dev')).toBe(false);
  });

  it('leaves a valid empty list when the last entry goes', () => {
    const file = listPath();
    addSandbox(file, { id: 'dev', hostname: 'abcd-001' });

    expect(removeSandbox(file, 'dev')).toBe(true);
    const list = loadSandboxListFile(file, 'project');
    expect(list.sandboxes).toEqual([]);
    expect(list.problems).toEqual([]);
  });

  it('round-trips: add, remove, add again', () => {
    const file = listPath();
    addSandbox(file, { id: 'dev', hostname: 'abcd-001' });
    removeSandbox(file, 'dev');
    addSandbox(file, { id: 'dev', hostname: 'abcd-002' });

    expect(loadSandboxListFile(file, 'project').sandboxes[0]?.hostname).toBe(
      'abcd-002.dx.commercecloud.salesforce.com',
    );
  });
});

describe('setSharedStorefronts', () => {
  it('adds a top-level list without reflowing the sandboxes above it', () => {
    // The insert trap again: `modify()` would have exploded the whole sandbox array to make
    // room for a key after it, which on a committed file is a diff across every line.
    const file = listPath();
    const original = [
      '{',
      '  "sandboxes": [',
      '    { "id": "dev", "hostname": "abcd-001.dx.commercecloud.salesforce.com" }',
      '  ]',
      '}',
      '',
    ].join('\n');
    fs.writeFileSync(file, original, 'utf8');

    setSharedStorefronts(file, [{ site: 'RefArch' }]);

    const contents = fs.readFileSync(file, 'utf8');
    expect(contents).toContain(
      '    { "id": "dev", "hostname": "abcd-001.dx.commercecloud.salesforce.com" }',
    );
    expect(loadSandboxListFile(file, 'project').sites).toEqual([{ site: 'RefArch' }]);
  });

  it('writes a bare string when there is no name, and an object when there is', () => {
    // Turning every entry into an object to accommodate the occasional label would make a
    // shared file worse for everyone who does not use them.
    const file = listPath();
    addSandbox(file, { id: 'dev', hostname: 'abcd-001' });

    setSharedStorefronts(file, [
      { site: 'RefArch' },
      { site: 'RefArchGlobal', label: 'EU storefront' },
    ]);

    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { sites: unknown[] };
    expect(raw.sites).toEqual(['RefArch', { site: 'RefArchGlobal', label: 'EU storefront' }]);
  });

  it('replaces an existing list rather than appending a second key', () => {
    const file = listPath();
    addSandbox(file, { id: 'dev', hostname: 'abcd-001' });
    setSharedStorefronts(file, [{ site: 'RefArch' }]);
    setSharedStorefronts(file, [{ site: 'Other' }]);

    expect(loadSandboxListFile(file, 'project').sites).toEqual([{ site: 'Other' }]);
    // One key, not two — a duplicate would make the file ambiguous and now unreadable.
    expect(fs.readFileSync(file, 'utf8').match(/"sites"/g)).toHaveLength(1);
  });

  it('removes the key entirely when the list is emptied', () => {
    const file = listPath();
    addSandbox(file, { id: 'dev', hostname: 'abcd-001' });
    setSharedStorefronts(file, [{ site: 'RefArch' }]);
    setSharedStorefronts(file, []);

    expect(fs.readFileSync(file, 'utf8')).not.toContain('"sites"');
    expect(loadSandboxListFile(file, 'project').sites).toEqual([]);
  });

  it('preserves CRLF and tabs', () => {
    const file = listPath();
    fs.writeFileSync(
      file,
      '{\r\n\t"sandboxes": [\r\n\t\t{ "id": "dev", "hostname": "abcd-001" }\r\n\t]\r\n}\r\n',
      'utf8',
    );

    setSharedStorefronts(file, [{ site: 'RefArch' }]);

    const contents = fs.readFileSync(file, 'utf8');
    expect(contents).not.toMatch(/[^\r]\n/);
    expect(contents).toContain('\t"sites"');
  });
});

describe('updateSandbox keeps an entry’s layout', () => {
  // Nothing asserted this before, which is how the alias writer shipped green while breaking
  // a compact entry open across nine lines. These compare bytes, not parsed values.
  const compact = [
    '{',
    '  "sandboxes": [',
    '    { "id": "dev", "hostname": "abcd-001.dx.commercecloud.salesforce.com", "username": "a@example.com" },',
    '    { "id": "qa", "hostname": "abcd-002.dx.commercecloud.salesforce.com" }',
    '  ]',
    '}',
    '',
  ].join('\n');

  it('adds a field to a one-line entry without breaking the line', () => {
    const file = listPath();
    fs.writeFileSync(file, compact, 'utf8');

    updateSandbox(file, 'dev', { aliases: { RefArch: 'https://dev-shop.example.com' } });

    const contents = fs.readFileSync(file, 'utf8');
    expect(contents).toContain(
      '    { "id": "dev", "hostname": "abcd-001.dx.commercecloud.salesforce.com", "username": "a@example.com", "aliases": { "RefArch": "https://dev-shop.example.com" } },',
    );
    // The entry nobody touched is byte-identical.
    expect(contents).toContain(
      '    { "id": "qa", "hostname": "abcd-002.dx.commercecloud.salesforce.com" }',
    );
  });

  it('replaces a value in a one-line entry without breaking the line either', () => {
    // The worse half: `modify()` reformats the value it replaces, so updating an alias broke
    // the line open even though the key was already there.
    const file = listPath();
    fs.writeFileSync(file, compact, 'utf8');
    updateSandbox(file, 'dev', { aliases: { RefArch: 'https://a.example.com' } });
    updateSandbox(file, 'dev', { aliases: { RefArch: 'https://b.example.com' } });

    expect(fs.readFileSync(file, 'utf8')).toContain(
      '"aliases": { "RefArch": "https://b.example.com" } },',
    );
  });

  it('keeps a plain field on one line too', () => {
    const file = listPath();
    fs.writeFileSync(file, compact, 'utf8');

    updateSandbox(file, 'dev', { codeVersion: 'version2' });

    expect(fs.readFileSync(file, 'utf8')).toContain('"username": "a@example.com", "codeVersion": "version2" },');
  });

  it('keeps an expanded entry expanded', () => {
    const file = listPath();
    const expanded = [
      '{',
      '  "sandboxes": [',
      '    {',
      '      "id": "dev",',
      '      "hostname": "abcd-001.dx.commercecloud.salesforce.com"',
      '    }',
      '  ]',
      '}',
      '',
    ].join('\n');
    fs.writeFileSync(file, expanded, 'utf8');

    updateSandbox(file, 'dev', { aliases: { RefArch: 'https://dev-shop.example.com' } });

    const contents = fs.readFileSync(file, 'utf8');
    expect(contents).toContain('      "aliases": {\n        "RefArch": "https://dev-shop.example.com"\n      }');
    expect(contents.startsWith('{\n  "sandboxes": [\n    {\n      "id": "dev",')).toBe(true);
  });

  it('preserves CRLF', () => {
    const file = listPath();
    fs.writeFileSync(
      file,
      '{\r\n  "sandboxes": [\r\n    { "id": "dev", "hostname": "abcd-001" }\r\n  ]\r\n}\r\n',
      'utf8',
    );

    updateSandbox(file, 'dev', { aliases: { RefArch: 'https://dev-shop.example.com' } });

    expect(fs.readFileSync(file, 'utf8')).not.toMatch(/[^\r]\n/);
  });
});
