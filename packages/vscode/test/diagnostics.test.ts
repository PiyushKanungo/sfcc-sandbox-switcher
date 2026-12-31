/**
 * The diagnostic report must be safe to paste into a public issue.
 *
 * That is a security property, not a nicety: this tool exists because SFCC credentials leak
 * by being pasted into chat, and a "paste this when reporting a bug" feature is a direct
 * invitation to do exactly that. So these tests push real-looking hostnames, usernames and
 * passwords through the report and assert none of them survive.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseDwJson } from '@dw-json-manager/core';
import { buildReport, redactHostname, redactUsername } from '../src/diagnostics';
import { SecretStorageCredentialStore } from '../src/secret-storage';
import type { Session } from '../src/session';
import * as mock from './vscode-mock';

const temporaryDirectories: string[] = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-diag-'));
  temporaryDirectories.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of temporaryDirectories) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('redactHostname', () => {
  it('reduces an on-demand host to its shape', () => {
    expect(redactHostname('abcd-001.dx.commercecloud.salesforce.com')).toBe(
      '<realm>-<nnn>.dx.commercecloud.salesforce.com',
    );
  });

  it('keeps the domain of a classic instance but drops the instance name', () => {
    const redacted = redactHostname('development-na01-acme.demandware.net');
    expect(redacted).toBe('<host>.demandware.net');
    expect(redacted).not.toContain('acme');
    expect(redacted).not.toContain('na01');
  });

  it('handles a host with no domain', () => {
    expect(redactHostname('localhost')).toBe('<host>');
  });

  it('reports absence plainly', () => {
    expect(redactHostname(undefined)).toBe('(none)');
    expect(redactHostname('')).toBe('(none)');
  });
});

describe('redactUsername', () => {
  it('keeps only the shape of an email', () => {
    const redacted = redactUsername('first.last@acme.org');
    expect(redacted).toBe('<user>@<domain>');
    expect(redacted).not.toContain('acme');
    expect(redacted).not.toContain('first');
  });

  it('handles a non-email username', () => {
    expect(redactUsername('admin')).toBe('<user>');
  });

  it('reports absence plainly', () => {
    expect(redactUsername(undefined)).toBe('(not set)');
  });
});

describe('the report leaks nothing', () => {
  // Values shaped like a real setup, none of which may appear in the output.
  const REAL_HOST = 'development-na01-acme.demandware.net';
  const REAL_USER = 'first.last@acme.org';
  const REAL_PASSWORD = 'SUPERSECRET-CANARY-9931';

  function session(dir: string): Session {
    return {
      kind: 'ready',
      file: path.join(dir, 'dw.json'),
      projectDir: dir,
      dwJson: {
        hostname: REAL_HOST,
        username: REAL_USER,
        password: REAL_PASSWORD,
        'code-version': 'dev',
        cartridge: ['app_acme'],
      },
      hostname: REAL_HOST,
      username: REAL_USER,
      codeVersion: 'dev',
      sandboxes: [
        {
          id: 'dev',
          label: 'Acme dev box',
          hostname: REAL_HOST,
          username: REAL_USER,
          protected: false,
          source: 'user',
        },
        {
          id: 'staging',
          hostname: 'staging-na01-acme.demandware.net',
          protected: true,
          source: 'project',
        },
      ],
      sites: [],
      problems: [],
      exposure: { kind: 'exposed', repositoryRoot: dir },
    };
  }

  it('redacts the paths inside sandbox list problems', async () => {
    // Problems are formatted by the core loader and lead with the absolute path of the list
    // file, so they arrive already carrying what the report promises to strip.
    const dir = tempDir();
    const store = new SecretStorageCredentialStore(new mock.TestSecretStorage() as never);
    const listFile = path.join(dir, 'sandboxes.json');

    const text = await buildReport(
      {
        ...(session(dir) as Extract<Session, { kind: 'ready' }>),
        problems: [`${listFile}: "sandboxes" must be an array.`],
      },
      store,
      '0.1.2',
    );

    expect(text).toContain('must be an array');
    expect(text).not.toContain(dir);
    expect(text).not.toContain(os.homedir());
  });

  async function report(): Promise<string> {
    mock.resetMock();
    const store = new SecretStorageCredentialStore(new mock.TestSecretStorage() as never);
    await store.set(`${REAL_USER}@${REAL_HOST}`, REAL_PASSWORD);
    return buildReport(session(tempDir()), store, '0.1.2');
  }

  it('contains no password', async () => {
    expect(await report()).not.toContain(REAL_PASSWORD);
  });

  it('contains no hostname', async () => {
    const text = await report();
    expect(text).not.toContain(REAL_HOST);
    expect(text).not.toContain('acme');
    expect(text).not.toContain('na01');
  });

  it('contains no username', async () => {
    const text = await report();
    expect(text).not.toContain(REAL_USER);
    expect(text).not.toContain('first.last');
  });

  it('does not leak the home directory, which carries the user name', async () => {
    const text = await report();
    expect(text).not.toContain(os.homedir());
  });

  it('does not leak directory names, which are routinely the client name', async () => {
    // A project folder called after the customer is the normal case in this domain, so a
    // path is as identifying as a hostname. Only the filename may survive.
    mock.resetMock();
    const store = new SecretStorageCredentialStore(new mock.TestSecretStorage() as never);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acme-secret-client-'));
    temporaryDirectories.push(dir);

    const text = await buildReport(session(dir), store, '0.1.2');

    expect(text).not.toContain('acme-secret-client');
    expect(text).not.toContain(dir);
    // The filename is kept, because that is what is actually useful when debugging.
    expect(text).toContain('dw.json');
    expect(text).toContain('sandboxes.json');
  });

  it('still says enough to debug with', async () => {
    const text = await report();

    expect(text).toContain('0.1.2');
    expect(text).toContain('demandware.net'); // instance *kind* survives
    expect(text).toMatch(/Sandboxes\s+2/);
    expect(text).toContain('protected');
    expect(text).toContain('password stored'); // presence, not value
    expect(text).toContain('WARNING'); // the gitignore exposure
    // The key names in dw.json are useful and are not secret.
    expect(text).toContain('cartridge');
  });

  it('reports a missing credential without inventing one', async () => {
    mock.resetMock();
    const store = new SecretStorageCredentialStore(new mock.TestSecretStorage() as never);
    const text = await buildReport(session(tempDir()), store, '0.1.2');
    expect(text).toContain('no stored password');
  });
});

describe('the report handles every session state', () => {
  const store = (): SecretStorageCredentialStore =>
    new SecretStorageCredentialStore(new mock.TestSecretStorage() as never);

  it('no dw.json', async () => {
    expect(await buildReport({ kind: 'none' }, store(), '0.1.2')).toContain('no dw.json found');
  });

  it('dw.js', async () => {
    const text = await buildReport(
      { kind: 'unwritable', file: path.join(tempDir(), 'dw.js') },
      store(),
      '0.1.2',
    );
    expect(text).toContain('will not rewrite');
  });

  it('unparseable dw.json', async () => {
    const text = await buildReport(
      { kind: 'unreadable', file: path.join(tempDir(), 'dw.json'), message: 'not valid JSON' },
      store(),
      '0.1.2',
    );
    expect(text).toContain('could not be parsed');
  });

  it('redacts the path inside a real parse failure, not just the ones it formats itself', async () => {
    // The message is built by the core parser, which leads with the absolute path. Feeding a
    // hand-written string here is what hid the leak: nothing exercised the text the product
    // actually produces, so the report published the developer's username and their project
    // folder — routinely the client's name — under a line promising it was safe to paste.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-confidential-client-'));
    const file = path.join(dir, 'dw.json');
    fs.writeFileSync(file, '{ "hostname": }');

    let message = '';
    try {
      parseDwJson(fs.readFileSync(file, 'utf8'), file);
    } catch (error) {
      message = (error as Error).message;
    }
    // The message really does carry the path, or this test proves nothing.
    expect(message).toContain('confidential-client');

    const text = await buildReport({ kind: 'unreadable', file, message }, store(), '0.1.2');

    expect(text).toContain('could not be parsed');
    expect(text).not.toContain('confidential-client');
    expect(text).not.toContain(os.homedir());
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
