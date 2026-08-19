/**
 * R5 — add and remove sandboxes without hand-editing JSON.
 *
 * `sandboxes.json` is usually committed and shared, so these edits carry the same
 * obligation as `dw.json`: touch one element, leave a teammate's formatting and comments
 * intact.
 */

import * as fs from 'fs';
import * as path from 'path';
import { addSandbox, removeSandbox } from '../src/sandbox-file';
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
    expect(loadSandboxListFile(file, 'project').sandboxes.map((s) => s.id)).toEqual(['dev', 'qa']);
  });

  it('writes no byte-order mark', () => {
    const file = listPath();
    addSandbox(file, { id: 'dev', hostname: 'abcd-001' });
    expect(fs.readFileSync(file)[0]).toBe(0x7b);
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
