import * as fs from 'fs';
import * as path from 'path';
import { FileCredentialStore } from '../src/credentials/file-store';
import { MemoryCredentialStore, credentialAccount } from '../src/credentials/types';
import { cleanupTempDirs, makeTempDir } from './helpers';

afterAll(cleanupTempDirs);

const ACCOUNT = credentialAccount('first.last@example.com', 'abcd-001.dx.commercecloud.salesforce.com');

describe('credentialAccount (R6)', () => {
  it('keys a secret by username@hostname', () => {
    expect(ACCOUNT).toBe('first.last@example.com@abcd-001.dx.commercecloud.salesforce.com');
  });

  it('keeps the same user on two instances separate', () => {
    expect(credentialAccount('u@example.com', 'abcd-001.dx.commercecloud.salesforce.com')).not.toBe(
      credentialAccount('u@example.com', 'efgh-002.dx.commercecloud.salesforce.com'),
    );
  });
});

describe('MemoryCredentialStore', () => {
  it('round-trips and deletes', async () => {
    const store = new MemoryCredentialStore();
    expect(await store.get(ACCOUNT)).toBeUndefined();

    await store.set(ACCOUNT, 'placeholder-secret');
    expect(await store.get(ACCOUNT)).toBe('placeholder-secret');

    await store.delete(ACCOUNT);
    expect(await store.get(ACCOUNT)).toBeUndefined();
  });
});

describe('FileCredentialStore — opt-in only', () => {
  it('refuses to construct without an explicit acknowledgement', () => {
    expect(() => new FileCredentialStore({ allowInsecureFileStore: false })).toThrow(
      /Refusing to store credentials in a plaintext file/,
    );
  });

  it('defaults to ~/.dw-json-manager/credentials.json', () => {
    const store = new FileCredentialStore({ allowInsecureFileStore: true, homeDir: '/home/dev' });
    expect(store.file).toBe(path.join('/home/dev', '.dw-json-manager', 'credentials.json'));
  });

  it('round-trips, overwrites and deletes', async () => {
    const file = path.join(makeTempDir(), 'credentials.json');
    const store = new FileCredentialStore({ allowInsecureFileStore: true, file });

    expect(await store.get(ACCOUNT)).toBeUndefined();

    await store.set(ACCOUNT, 'first-secret');
    expect(await store.get(ACCOUNT)).toBe('first-secret');

    await store.set(ACCOUNT, 'second-secret');
    expect(await store.get(ACCOUNT)).toBe('second-secret');

    await store.delete(ACCOUNT);
    expect(await store.get(ACCOUNT)).toBeUndefined();
    // Deleting something absent is not an error.
    await expect(store.delete(ACCOUNT)).resolves.toBeUndefined();
  });

  it('keeps separate accounts independent', async () => {
    const file = path.join(makeTempDir(), 'credentials.json');
    const store = new FileCredentialStore({ allowInsecureFileStore: true, file });
    const other = credentialAccount('first.last@example.com', 'efgh-002.dx.commercecloud.salesforce.com');

    await store.set(ACCOUNT, 'one');
    await store.set(other, 'two');

    expect(await store.get(ACCOUNT)).toBe('one');
    expect(await store.get(other)).toBe('two');
  });

  it('creates parent directories', async () => {
    const file = path.join(makeTempDir(), 'nested', 'deeper', 'credentials.json');
    const store = new FileCredentialStore({ allowInsecureFileStore: true, file });
    await store.set(ACCOUNT, 'secret');
    expect(fs.existsSync(file)).toBe(true);
  });

  it('treats a corrupt store as empty rather than wedging', async () => {
    const file = path.join(makeTempDir(), 'credentials.json');
    fs.writeFileSync(file, 'not json at all', 'utf8');

    const store = new FileCredentialStore({ allowInsecureFileStore: true, file });
    expect(await store.get(ACCOUNT)).toBeUndefined();

    await store.set(ACCOUNT, 'secret');
    expect(await store.get(ACCOUNT)).toBe('secret');
  });

  const posixOnly = process.platform === 'win32' ? it.skip : it;
  posixOnly('writes the file with mode 0600', async () => {
    const file = path.join(makeTempDir(), 'credentials.json');
    const store = new FileCredentialStore({ allowInsecureFileStore: true, file });

    await store.set(ACCOUNT, 'secret');

    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  posixOnly('re-applies 0600 to a pre-existing loose-permission file', async () => {
    const file = path.join(makeTempDir(), 'credentials.json');
    fs.writeFileSync(file, '{}', { mode: 0o644 });
    fs.chmodSync(file, 0o644);

    const store = new FileCredentialStore({ allowInsecureFileStore: true, file });
    await store.set(ACCOUNT, 'secret');

    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });
});
