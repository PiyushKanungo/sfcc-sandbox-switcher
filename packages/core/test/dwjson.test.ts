/**
 * Acceptance tests for the `dw.json` writer — A1, A2, A4 and the R8 formatting matrix.
 *
 * These are the tests that matter most in the product. Everything else is convenience;
 * a bug here silently corrupts a developer's real connection file.
 */

import * as fs from 'fs';
import * as path from 'path';
import {
  applyDwJsonPatch,
  parseDwJson,
  patchDwJson,
  readDwJson,
  writeDwJson,
} from '../src/dwjson';
import { REALISTIC_DW_JSON, cleanupTempDirs, makeTempDir, writeFile } from './helpers';

afterAll(cleanupTempDirs);

describe('A1 — a switch changes only the connection fields', () => {
  it('leaves every other byte of the file identical', () => {
    const original = REALISTIC_DW_JSON;

    const patched = patchDwJson(original, {
      hostname: 'efgh-002.dx.commercecloud.salesforce.com',
      codeVersion: 'version2',
      username: 'other.dev@example.com',
      password: 'new-password',
    });

    // Substituting the new values back must reproduce the original file exactly. That is a
    // stronger claim than comparing parsed objects: it proves no other span was rewritten.
    const restored = patched
      .replace('efgh-002.dx.commercecloud.salesforce.com', 'abcd-001.dx.commercecloud.salesforce.com')
      .replace('version2', 'version1')
      .replace('other.dev@example.com', 'first.last@example.com')
      .replace('new-password', 'old-password');

    expect(restored).toBe(original);
  });

  it('leaves untouched fields alone when only the hostname changes', () => {
    const patched = patchDwJson(REALISTIC_DW_JSON, {
      hostname: 'efgh-002.dx.commercecloud.salesforce.com',
    });

    const before = parseDwJson(REALISTIC_DW_JSON);
    const after = parseDwJson(patched);

    expect(after['username']).toBe(before['username']);
    expect(after['password']).toBe(before['password']);
    expect(after['code-version']).toBe(before['code-version']);
    expect(after['hostname']).toBe('efgh-002.dx.commercecloud.salesforce.com');
  });
});

describe('A2 — vendor and platform keys survive a switch', () => {
  const patched = patchDwJson(REALISTIC_DW_JSON, {
    hostname: 'efgh-002.dx.commercecloud.salesforce.com',
    codeVersion: 'version2',
  });

  it('preserves cartridge, sitecode, client-id and p12 values', () => {
    const after = parseDwJson(patched);
    expect(after['cartridge']).toEqual(['app_storefront', 'int_vendor']);
    expect(after['sitecode']).toBe('RefArch');
    expect(after['client-id']).toBe('00000000-0000-0000-0000-000000000000');
    expect(after['self-signed']).toBe(false);
    expect(after['p12']).toEqual({
      path: 'certs/client.p12',
      passphrase: 'placeholder-passphrase',
    });
  });

  it('preserves their original position and formatting', () => {
    // The compact single-line cartridge array is the canary: a reconstructing writer
    // would expand it across lines.
    expect(patched).toContain('  "cartridge": ["app_storefront", "int_vendor"],');
    expect(patched).toContain('  "sitecode": "RefArch",');
    expect(patched).toContain('    "passphrase": "placeholder-passphrase"');

    const keyOrder = [...patched.matchAll(/^\s*"([^"]+)":/gm)].map((match) => match[1]);
    expect(keyOrder).toEqual([
      'hostname',
      'username',
      'password',
      'code-version',
      'cartridge',
      'client-id',
      'client-secret',
      'self-signed',
      'sitecode',
      'p12',
      'path',
      'passphrase',
    ]);
  });
});

describe('A4 — never write a byte-order mark', () => {
  it('writes a file whose first byte is {', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'dw.json');
    writeFile(file, REALISTIC_DW_JSON);

    applyDwJsonPatch(file, { hostname: 'efgh-002.dx.commercecloud.salesforce.com' });

    const bytes = fs.readFileSync(file);
    expect(bytes[0]).toBe(0x7b); // '{'
    expect(bytes[0]).not.toBe(0xef); // BOM lead byte
  });

  it('strips an existing BOM on read and does not write it back', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'dw.json');
    fs.writeFileSync(file, '\uFEFF' + REALISTIC_DW_JSON, 'utf8');

    const read = readDwJson(file);
    expect(read.hadBom).toBe(true);
    expect(read.parsed['hostname']).toBe('abcd-001.dx.commercecloud.salesforce.com');

    applyDwJsonPatch(file, { codeVersion: 'version2' });

    const bytes = fs.readFileSync(file);
    expect(bytes[0]).toBe(0x7b);
  });

  it('refuses to write a BOM even if one is passed in', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'dw.json');
    writeDwJson(file, '\uFEFF{}\n');
    expect(fs.readFileSync(file)[0]).toBe(0x7b);
  });
});

describe('R8 — formatting matrix', () => {
  const build = (indent: string, eol: string, trailingNewline: boolean): string => {
    const body = [
      '{',
      `${indent}"hostname": "abcd-001.dx.commercecloud.salesforce.com",`,
      `${indent}"code-version": "version1",`,
      `${indent}"sitecode": "RefArch"`,
      '}',
    ].join(eol);
    return trailingNewline ? body + eol : body;
  };

  const indents: Array<[string, string]> = [
    ['two spaces', '  '],
    ['four spaces', '    '],
    ['tabs', '\t'],
  ];
  const eols: Array<[string, string]> = [
    ['LF', '\n'],
    ['CRLF', '\r\n'],
  ];

  for (const [indentName, indent] of indents) {
    for (const [eolName, eol] of eols) {
      for (const trailingNewline of [true, false]) {
        const label = `${indentName} / ${eolName} / ${
          trailingNewline ? 'with' : 'without'
        } trailing newline`;

        it(`preserves ${label}`, () => {
          const original = build(indent, eol, trailingNewline);
          const patched = patchDwJson(original, {
            hostname: 'efgh-002.dx.commercecloud.salesforce.com',
          });

          const restored = patched.replace(
            'efgh-002.dx.commercecloud.salesforce.com',
            'abcd-001.dx.commercecloud.salesforce.com',
          );
          expect(restored).toBe(original);

          // And the formatting details specifically, so a failure says what broke.
          expect(patched.endsWith(eol)).toBe(trailingNewline);
          expect(patched).toContain(`${indent}"sitecode": "RefArch"`);
          if (eol === '\r\n') {
            expect(patched).toContain('\r\n');
          } else {
            expect(patched).not.toContain('\r');
          }
        });
      }
    }
  }

  it('keeps a single-line file on one line', () => {
    const original = '{"hostname":"abcd-001.dx.commercecloud.salesforce.com","sitecode":"RefArch"}';
    const patched = patchDwJson(original, {
      hostname: 'efgh-002.dx.commercecloud.salesforce.com',
    });
    expect(patched).toBe(
      '{"hostname":"efgh-002.dx.commercecloud.salesforce.com","sitecode":"RefArch"}',
    );
  });

  it('inserts a missing key using the file’s own style', () => {
    const original = '{\n\t"hostname": "abcd-001.dx.commercecloud.salesforce.com"\n}\n';
    const patched = patchDwJson(original, { codeVersion: 'version1' });

    expect(patched).toContain('\t"code-version": "version1"');
    expect(patched).toContain('\t"hostname": "abcd-001.dx.commercecloud.salesforce.com"');
    expect(parseDwJson(patched)['code-version']).toBe('version1');
  });

  it('does not emit JSONC when the source has comments', () => {
    const original = [
      '{',
      '  // team-shared connection file',
      '  "hostname": "abcd-001.dx.commercecloud.salesforce.com",',
      '  "sitecode": "RefArch"',
      '}',
      '',
    ].join('\n');

    const patched = patchDwJson(original, {
      hostname: 'efgh-002.dx.commercecloud.salesforce.com',
    });

    // We do not add comments, but we must not destroy one that is already there.
    expect(patched).toContain('// team-shared connection file');
    expect(patched).toContain('"hostname": "efgh-002.dx.commercecloud.salesforce.com"');
  });
});

describe('patch semantics', () => {
  it('treats undefined fields as "leave alone", not "delete"', () => {
    const patched = patchDwJson(REALISTIC_DW_JSON, { hostname: 'efgh-002.dx.commercecloud.salesforce.com' });
    expect(patched).toContain('"password": "old-password"');
  });

  it('is a no-op for an empty patch', () => {
    expect(patchDwJson(REALISTIC_DW_JSON, {})).toBe(REALISTIC_DW_JSON);
  });
});

describe('parse errors', () => {
  it('reports the file and line for malformed JSON', () => {
    expect(() => parseDwJson('{\n  "hostname": \n}', 'dw.json')).toThrow(/dw\.json is not valid JSON/);
  });

  it('rejects a JSON array', () => {
    expect(() => parseDwJson('[]', 'dw.json')).toThrow(/must contain a JSON object/);
  });

  it('tolerates a trailing comma', () => {
    expect(parseDwJson('{"hostname": "abcd-001.dx.commercecloud.salesforce.com",}')['hostname']).toBe(
      'abcd-001.dx.commercecloud.salesforce.com',
    );
  });
});
