/**
 * Every tool that reads `dw.json` must end a switch on the same sandbox.
 *
 * The two readers below are deliberately re-implemented from each tool's own source rather
 * than borrowed from the code under test: a shared mistake would otherwise agree with itself.
 */

import * as fs from 'fs';
import * as path from 'path';
import {
  configProblems,
  preparePasswordUpdate,
  prepareSwitch,
  readConfigEntries,
  readTargets,
  readTopLevelOnly,
  removeConfigPasswords,
  switchDwJson,
} from '../src/dwjson-targets';
import { type DwJson, parseDwJson } from '../src/dwjson';
import { removeProperty, renameProperty } from '../src/json-edit';
import { REALISTIC_DW_JSON, cleanupTempDirs, makeTempDir, writeFile } from './helpers';

afterAll(cleanupTempDirs);

const host = (id: string): string => `${id}.dx.commercecloud.salesforce.com`;
const DEV = host('abcd-001');
const UAT = host('abcd-002');
const QA = host('abcd-003');
const OPTIONS = { eol: '\n' as const, indent: { insertSpaces: true, tabSize: 2 } };
const TO_UAT = { hostname: UAT, username: 'uat-user', password: 'uat-secret' };

type Loose = Record<string, unknown>;
interface Seen {
  hostname?: unknown;
  version?: unknown;
  webdav?: unknown;
  password?: unknown;
}

/** Prophet, sfcc-ci and sfcc-dev-mcp. */
function prophet(text: string): Seen {
  const root = parseDwJson(text) as Loose;
  return {
    hostname: root['hostname'],
    // Falls through on an empty string too, as Prophet does.
    version: root['code-version'] === '' ? root['version'] : (root['code-version'] ?? root['version']),
    password: root['password'],
  };
}

/** Salesforce's CLI, MCP server and VS Code extension. */
function salesforce(text: string): Seen {
  const root = parseDwJson(text) as Loose;
  const configs = (Array.isArray(root['configs']) ? root['configs'] : []) as Loose[];
  let entry: Loose | undefined = configs.find((item) => item?.['active'] === true);
  if (entry === undefined) {
    entry = root['active'] === false ? {} : root;
  } else if (entry['name'] !== undefined && entry['name'] === root['name']) {
    entry = root;
  }
  const names: Record<string, keyof Seen> = {
    hostname: 'hostname',
    server: 'hostname',
    'code-version': 'version',
    codeVersion: 'version',
    'webdav-hostname': 'webdav',
    webdavHostname: 'webdav',
    'webdav-server': 'webdav',
    'secure-server': 'webdav',
    secureHostname: 'webdav',
    password: 'password',
  };
  const seen: Seen = {};
  for (const [key, value] of Object.entries(entry)) {
    const name = names[key];
    if (name !== undefined && seen[name] === undefined) {
      seen[name] = value;
    }
  }
  return seen;
}

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const account = { username: 'dev-user', password: 'dev-secret' };

const FORMATS: Record<string, unknown> = {
  'plain top level': { hostname: DEV, ...account, 'code-version': 'v1' },
  'configs only': {
    configs: [
      { name: 'dev', active: true, hostname: DEV, ...account, 'code-version': 'v1' },
      { name: 'uat', active: false, hostname: UAT, ...account, 'code-version': 'v2' },
    ],
  },
  'configs without the target': {
    configs: [{ name: 'dev', active: true, hostname: DEV, ...account, 'code-version': 'v1' }],
  },
  'top level and an active entry that disagree': {
    hostname: DEV,
    ...account,
    'code-version': 'v1',
    configs: [
      { name: 'qa', active: true, hostname: QA, ...account },
      { name: 'uat', hostname: UAT, 'code-version': 'v2' },
    ],
  },
  'top level switched off': { active: false, hostname: DEV, ...account, configs: [] },
  'named like the target': {
    name: 'uat',
    hostname: DEV,
    ...account,
    configs: [{ name: 'uat', hostname: UAT, 'code-version': 'v2' }],
  },
  'server and codeVersion': { server: DEV, codeVersion: 'v1', ...account },
  'both spellings at once': {
    server: DEV,
    hostname: DEV,
    codeVersion: 'v1',
    'code-version': 'v1',
    ...account,
  },
  'separate upload address': {
    hostname: DEV,
    'secure-server': 'cert.dev.example.com',
    webdavHostname: 'cert.dev.example.com',
    ...account,
  },
  'several active entries': {
    configs: [
      { name: 'dev', active: true, hostname: DEV },
      { name: 'qa', active: true, hostname: QA },
      { hostname: UAT, 'code-version': 'v2' },
    ],
  },
  'configs that is not a list': { hostname: DEV, ...account, configs: 'nope' },
  'configs with junk in it': {
    hostname: DEV,
    ...account,
    configs: [null, 3, 'x', { active: true, hostname: DEV }],
  },
  'only an active flag': { active: true, hostname: DEV, ...account },
};

describe('switching any known format', () => {
  for (const [name, value] of Object.entries(FORMATS)) {
    it(`moves every reader together: ${name}`, () => {
      const after = switchDwJson(json(value), TO_UAT, OPTIONS);

      expect(prophet(after).hostname).toBe(UAT);
      expect(prophet(after).password).toBe('uat-secret');
      expect(salesforce(after).hostname).toBe(UAT);
      expect(salesforce(after).webdav).toBeUndefined();
      const version = salesforce(after).version;
      expect(version === undefined || version === prophet(after).version).toBe(true);

      const targets = readTargets(parseDwJson(after));
      expect(targets.hostname).toBe(UAT);
      expect(targets.salesforce).toBeUndefined();
    });

    it(`does nothing the second time: ${name}`, () => {
      const once = switchDwJson(json(value), TO_UAT, OPTIONS);
      expect(switchDwJson(once, TO_UAT, OPTIONS)).toBe(once);
    });

    it(`comes back again: ${name}`, () => {
      const there = switchDwJson(json(value), TO_UAT, OPTIONS);
      const back = switchDwJson(
        there,
        { hostname: DEV, username: 'dev-user', password: 'dev-secret' },
        OPTIONS,
      );
      expect(prophet(back).hostname).toBe(DEV);
      expect(salesforce(back).hostname).toBe(DEV);
    });
  }

  it('uses a declared code version everywhere', () => {
    const after = switchDwJson(
      json(FORMATS['configs only']),
      { ...TO_UAT, codeVersion: 'v9' },
      OPTIONS,
    );
    expect(prophet(after).version).toBe('v9');
    expect(salesforce(after).version).toBe('v9');
  });

  it('gives Prophet the code version it could not see before', () => {
    expect(prophet(switchDwJson(json(FORMATS['configs only']), TO_UAT, OPTIONS)).version).toBe(
      'v2',
    );
    const unlisted = switchDwJson(json(FORMATS['configs without the target']), TO_UAT, OPTIONS);
    expect(prophet(unlisted).version).toBe('v1');
  });

  it('writes the new upload address when there is one', () => {
    const after = switchDwJson(
      json(FORMATS['separate upload address']),
      { ...TO_UAT, webdavHostname: 'cert.uat.example.com' },
      OPTIONS,
    );
    expect(salesforce(after).webdav).toBe('cert.uat.example.com');
    expect(after).not.toContain('cert.dev');
  });

  it('keeps the upload address when re-selecting the same sandbox', () => {
    const after = switchDwJson(
      json(FORMATS['separate upload address']),
      { hostname: DEV, username: 'dev-user', password: 'dev-secret' },
      OPTIONS,
    );
    expect(salesforce(after).webdav).toBe('cert.dev.example.com');
  });

  it('does not add a password to an entry that has none', () => {
    const after = switchDwJson(json(FORMATS['several active entries']), TO_UAT, OPTIONS);
    const configs = (parseDwJson(after) as Loose)['configs'] as Loose[];
    expect(configs[2]).toEqual({ hostname: UAT, 'code-version': 'v2', active: true });
  });

  it('drops a name that would now reach the wrong sandbox', () => {
    const after = switchDwJson(json({ name: 'dev', hostname: DEV, ...account }), TO_UAT, OPTIONS);
    expect(parseDwJson(after)).not.toHaveProperty('name');
  });

  it('prefers the matching username, then the entry already in use', () => {
    const configs = [
      { name: 'a', hostname: UAT, username: 'someone' },
      { name: 'b', hostname: UAT, username: 'uat-user' },
    ];
    const pick = (value: unknown): unknown =>
      (
        (parseDwJson(switchDwJson(json(value), TO_UAT, OPTIONS)) as Loose)['configs'] as Loose[]
      ).find((entry) => entry['active'] === true)?.['name'];
    expect(pick({ configs })).toBe('b');
    const twins = ['c', 'd'].map((name) => ({ name, hostname: UAT }));
    expect(pick({ configs: [twins[0], { ...twins[1], active: true }] })).toBe('d');
  });
});

describe('what a switch leaves alone', () => {
  it('makes the same edit as ever to a plain file', () => {
    const after = switchDwJson(REALISTIC_DW_JSON, TO_UAT, OPTIONS);
    expect(after).toBe(
      REALISTIC_DW_JSON.replace(DEV, UAT)
        .replace('first.last@example.com', 'uat-user')
        .replace('old-password', 'uat-secret'),
    );
  });

  it('keeps comments, tabs, CRLF and unknown keys byte for byte', () => {
    const source = [
      '{',
      '\t// Prophet reads this part',
      `\t"hostname": "${DEV}", // mine`,
      '\t"username": "dev-user",',
      '\t"password": "dev-secret",',
      '\t"webdav-hostname": "cert.dev.example.com", // the certificate host',
      '\t"oauthScopes": ["a",   "b"],',
      '\t"configs": [',
      `\t\t{ "name": "dev", "active": true, "hostname": "${DEV}" },`,
      `\t\t{ "name": "uat",   "hostname": "${UAT}", "client-id": "x" } /* shared */`,
      '\t]',
      '}',
      '',
    ].join('\r\n');
    const after = switchDwJson(source, TO_UAT, {
      eol: '\r\n',
      indent: { insertSpaces: false, tabSize: 4 },
    });

    expect(after).toBe(
      [
        '{',
        '\t// Prophet reads this part',
        `\t"hostname": "${UAT}", // mine`,
        '\t"username": "uat-user",',
        '\t"password": "uat-secret",',
        '\t// the certificate host',
        '\t"oauthScopes": ["a",   "b"],',
        '\t"configs": [',
        `\t\t{ "name": "dev", "active": false, "hostname": "${DEV}" },`,
        `\t\t{ "name": "uat",   "hostname": "${UAT}", "client-id": "x", "active": true } /* shared */`,
        '\t]',
        '}',
        '',
      ].join('\r\n'),
    );
  });

  it('reports no change when the file already says it', () => {
    const file = writeFile(path.join(makeTempDir(), 'dw.json'), REALISTIC_DW_JSON);
    prepareSwitch(file, TO_UAT).write();
    expect(prepareSwitch(file, TO_UAT).changed).toBe(false);
    expect(prepareSwitch(file, { ...TO_UAT, password: 'other' }).changed).toBe(true);
  });
});

describe('reading', () => {
  it('names both sandboxes when the tools disagree', () => {
    const targets = readTargets(
      FORMATS['top level and an active entry that disagree'] as DwJson,
    );
    expect(targets.hostname).toBe(DEV);
    expect(targets.salesforce).toEqual({ hostname: QA });
  });

  it('notices two code versions on one sandbox', () => {
    const targets = readTargets({
      hostname: DEV,
      'code-version': 'v1',
      configs: [{ active: true, hostname: DEV, 'code-version': 'v2' }],
    });
    expect(targets.salesforce).toEqual({ hostname: DEV, codeVersion: 'v2' });
  });

  it('finds the sandbox in a file with only configs', () => {
    expect(readTargets(FORMATS['configs only'] as DwJson)).toEqual({
      hostname: DEV,
      codeVersion: 'v1',
      username: 'dev-user',
    });
  });

  it('takes the first spelling in the file, as Salesforce does', () => {
    expect(readTargets({ server: QA, hostname: DEV }).salesforce).toEqual({
      hostname: QA,
    });
  });

  it('lists usable entries and describes the others without quoting them', () => {
    const file = {
      configs: [
        { name: 'dev', hostname: 'abcd-001', safety: { level: 'NO_DELETE' } },
        { name: 'api', 'client-id': 'x' },
        { hostname: 'CANARY secret value' },
        7,
      ],
    } as DwJson;
    expect(readConfigEntries(file)).toEqual([{ name: 'dev', hostname: DEV, guarded: true }]);
    const problems = configProblems(file, 'dw.json');
    expect(problems).toHaveLength(2);
    expect(problems.join(' ')).not.toContain('CANARY');
    expect(configProblems({ configs: 'CANARY' }, 'dw.json').join()).not.toContain(
      'CANARY',
    );
  });

  it('knows when the top level is the only copy of a sandbox', () => {
    expect(readTopLevelOnly({ name: 'dev', hostname: DEV })?.name).toBe('dev');
    expect(
      readTopLevelOnly({ hostname: DEV, configs: [{ hostname: DEV }] }),
    ).toBeUndefined();
  });

  it('refuses two active flags in one entry', () => {
    expect(() =>
      parseDwJson(`{ "configs": [{ "active": true, "active": false, "hostname": "${DEV}" }] }`),
    ).toThrow('more than one "active"');
  });
});

describe('two people on one sandbox', () => {
  const CI = { name: 'ci', hostname: UAT, username: 'ci-user', password: 'ci-only-copy' };
  const change = (source: unknown): Loose =>
    parseDwJson(switchDwJson(json(source), TO_UAT, OPTIONS));

  it('never writes over the entry of somebody else', () => {
    const after = change({ hostname: DEV, configs: [{ ...CI, active: true }] });
    expect(after['configs']).toEqual([{ ...CI, active: false }]);
    // With no entry active, Salesforce's tools fall back to the top level.
    expect(after).toMatchObject({ hostname: UAT, username: 'uat-user', password: 'uat-secret' });
    expect(readTargets(after).salesforce).toBeUndefined();
  });

  it('uses the entry with the right name, even when the other one is active', () => {
    const mine = { name: 'mine', hostname: UAT, username: 'UAT-User', password: 'old' };
    const after = change({ hostname: DEV, configs: [{ ...CI, active: true }, mine] });
    expect((after['configs'] as Loose[]).map((entry) => [entry['active'], entry['password']])).toEqual(
      [
        [false, 'ci-only-copy'],
        [true, 'uat-secret'],
      ],
    );
  });

  it('does not put a new password next to another name', () => {
    const source = { hostname: UAT, username: 'deploy', password: 'theirs', configs: [CI] };
    const file = writeFile(path.join(makeTempDir(), 'dw.json'), json(source));
    const prepared = preparePasswordUpdate(file, { hostname: UAT, username: 'me' }, 'mine');
    expect(prepared.changed).toBe(false);
    prepared.write();
    expect(parseDwJson(fs.readFileSync(file, 'utf8'))).toEqual(source);
  });
});

describe('passwords', () => {
  it('updates every copy for that sandbox and no other', () => {
    const file = writeFile(
      path.join(makeTempDir(), 'dw.json'),
      json({
        hostname: DEV,
        password: 'old',
        configs: [
          { hostname: DEV, active: true, password: 'old' },
          { hostname: DEV },
          { hostname: UAT, password: 'keep' },
        ],
      }),
    );
    preparePasswordUpdate(file, { hostname: DEV, username: 'me' }, 'new').write();
    const after = parseDwJson(fs.readFileSync(file, 'utf8')) as Loose;
    expect(after['password']).toBe('new');
    expect((after['configs'] as Loose[]).map((entry) => entry['password'])).toEqual([
      'new',
      undefined,
      'keep',
    ]);
  });

  it('removes only the ones it is told to', () => {
    const file = writeFile(
      path.join(makeTempDir(), 'dw.json'),
      json({
        password: 'top',
        configs: [
          { hostname: DEV, password: 'gone' },
          { hostname: UAT, password: 'keep' },
        ],
      }),
    );
    removeConfigPasswords(file, [DEV]);
    const text = fs.readFileSync(file, 'utf8');
    expect(text).not.toContain('gone');
    expect(text).toContain('keep');
    expect(text).toContain('top');
  });
});

describe('removing and renaming a property', () => {
  const cases: Array<[string, string, string]> = [
    ['first inline', '{ "a": 1, "b": 2 }', '{ "b": 2 }'],
    ['only', '{ "a": 1 }', '{ }'],
    ['last inline', '{ "b": 2, "a": 1 }', '{ "b": 2 }'],
    ['own line', '{\n  "a": 1,\n  "b": 2\n}', '{\n  "b": 2\n}'],
    ['last line', '{\n  "b": 2,\n  "a": 1\n}', '{\n  "b": 2\n}'],
    ['comment before the comma', '{ "a": 1 /* x */, "b": 2 }', '{ /* x */ "b": 2 }'],
    ['comment with a comma in it', '{ "b": 2, // x, y\n  "a": 1\n}', '{ "b": 2 // x, y\n}'],
    ['trailing comma', '{ "b": 2, "a": 1, }', '{ "b": 2, }'],
    ['absent', '{ "b": 2 }', '{ "b": 2 }'],
  ];
  for (const [name, before, after] of cases) {
    it(`removes: ${name}`, () => {
      expect(removeProperty(before, [], 'a')).toBe(after);
    });
  }

  it('renames in place', () => {
    expect(renameProperty('{ "a" : 1 }', [], 'a', 'b')).toBe('{ "b" : 1 }');
    expect(renameProperty('{ "a" : 1 }', [], 'x', 'b')).toBe('{ "a" : 1 }');
  });
});
