/**
 * Security invariants (R6, PRD §3, §8).
 *
 * These guard the promises the product makes about credentials. They are written as
 * behavioural tests rather than reviews because the risky paths are easy to reintroduce:
 * an error message that helpfully quotes its input is the natural thing to write, and it is
 * exactly what leaks a mis-pasted password into a VS Code notification and the editor's logs.
 */

import * as fs from 'fs';
import * as path from 'path';
import { FileCredentialStore } from '../src/credentials/file-store';
import { applyDwJsonPatch, parseDwJson, patchDwJson } from '../src/dwjson';
import { normalizeHostname, shortenHostname } from '../src/hostname';
import { loadSandboxes, projectSandboxListPath } from '../src/sandboxes';
import { REALISTIC_DW_JSON, cleanupTempDirs, makeTempDir, writeFile } from './helpers';

afterAll(cleanupTempDirs);

/** A value that must never appear anywhere it is not explicitly meant to. */
const CANARY = 'SUPERSECRET-CANARY-9931';

/** Run a function and return everything it exposed: return value, error message and stack. */
function surfaceOf(fn: () => unknown): string {
  try {
    return JSON.stringify(fn()) ?? '';
  } catch (error) {
    return `${(error as Error).message}\n${(error as Error).stack ?? ''}`;
  }
}

describe('error messages never echo their input', () => {
  // R4 lets the quick pick accept free text, so a mis-paste can put a password into any of
  // these. None of them may quote what they were given.
  const inputs: Array<[string, () => unknown]> = [
    ['normalizeHostname with a secret', () => normalizeHostname(CANARY)],
    ['normalizeHostname with a secret-looking URL', () => normalizeHostname(`https://${CANARY}`)],
    ['normalizeHostname with empty input', () => normalizeHostname('')],
    ['shortenHostname', () => shortenHostname(CANARY)],
  ];

  it.each(inputs)('%s', (_label, fn) => {
    const surface = surfaceOf(fn);
    // shortenHostname legitimately returns its input; only thrown output is under test.
    if (surface.startsWith('"')) {
      return;
    }
    expect(surface).not.toContain(CANARY);
  });

  it('does not quote file contents when dw.json is malformed', () => {
    const surface = surfaceOf(() =>
      parseDwJson(`{"password": "${CANARY}", "hostname": }`, 'dw.json'),
    );
    expect(surface).not.toContain(CANARY);
  });
});

describe('sandbox list never carries a secret into memory', () => {
  it('drops unknown keys rather than propagating them', () => {
    const homeDir = makeTempDir('dwjm-home-');
    const projectDir = makeTempDir('dwjm-project-');
    writeFile(
      projectSandboxListPath(projectDir),
      JSON.stringify({
        sandboxes: [
          {
            id: 'dev',
            hostname: 'abcd-001.dx.commercecloud.salesforce.com',
            // Somebody pastes a password into the shared list. It must not survive loading.
            password: CANARY,
            secret: CANARY,
          },
        ],
      }),
    );

    const list = loadSandboxes({ homeDir, projectDir });

    expect(JSON.stringify(list)).not.toContain(CANARY);
    expect(Object.keys(list.sandboxes[0] ?? {}).sort()).toEqual([
      'hostname',
      'id',
      'protected',
      'source',
    ]);
  });

  it('does not echo a rejected id, which could be anything', () => {
    const homeDir = makeTempDir('dwjm-home-');
    const projectDir = makeTempDir('dwjm-project-');
    writeFile(
      projectSandboxListPath(projectDir),
      JSON.stringify({ sandboxes: [{ id: `${CANARY} !`, hostname: 'abcd-001' }] }),
    );

    const list = loadSandboxes({ homeDir, projectDir });
    expect(JSON.stringify(list.problems)).not.toContain(CANARY);
  });
});

describe('R6 — a password reaches dw.json and nothing else', () => {
  it('writes the password only into dw.json', () => {
    const projectDir = makeTempDir('dwjm-project-');
    const dwJson = path.join(projectDir, 'dw.json');
    writeFile(dwJson, REALISTIC_DW_JSON);
    writeFile(
      projectSandboxListPath(projectDir),
      JSON.stringify({ sandboxes: [{ id: 'dev', hostname: 'abcd-001' }] }, null, 2),
    );

    applyDwJsonPatch(dwJson, {
      hostname: 'efgh-002.dx.commercecloud.salesforce.com',
      password: CANARY,
    });

    // Every other file in the project must be clean (A5, scoped to a switch operation).
    const others = fs
      .readdirSync(projectDir)
      .filter((name) => name !== 'dw.json')
      .map((name) => fs.readFileSync(path.join(projectDir, name), 'utf8'));

    expect(others.some((contents) => contents.includes(CANARY))).toBe(false);
    expect(fs.readFileSync(dwJson, 'utf8')).toContain(CANARY);
  });

  it('does not leave the old password behind after a switch', () => {
    // Switching accounts must replace the secret, not append a second copy of it.
    const patched = patchDwJson(REALISTIC_DW_JSON, { password: CANARY });
    expect(patched).not.toContain('old-password');
    expect(patched.match(new RegExp(CANARY, 'g'))).toHaveLength(1);
  });
});

describe('FileCredentialStore is opt-in and self-contained', () => {
  it('cannot be constructed by accident', () => {
    // The default path must be the safe one: no acknowledgement, no plaintext file.
    expect(() => new FileCredentialStore({ allowInsecureFileStore: false })).toThrow();
    expect(() => new FileCredentialStore({} as never)).toThrow();
  });

  it('writes secrets only to its own file', async () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'credentials.json');
    writeFile(path.join(dir, 'unrelated.json'), '{}\n');

    const store = new FileCredentialStore({ allowInsecureFileStore: true, file });
    await store.set('first.last@example.com@abcd-001.dx.commercecloud.salesforce.com', CANARY);

    expect(fs.readFileSync(path.join(dir, 'unrelated.json'), 'utf8')).not.toContain(CANARY);
    expect(fs.readFileSync(file, 'utf8')).toContain(CANARY);
  });

  it('carries a warning the front end is expected to show', () => {
    const store = new FileCredentialStore({
      allowInsecureFileStore: true,
      file: path.join(makeTempDir(), 'credentials.json'),
    });
    expect(store.warning).toMatch(/plaintext/i);
  });
});
