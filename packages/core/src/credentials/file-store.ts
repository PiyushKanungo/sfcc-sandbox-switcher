/**
 * Last-resort credential store: a mode-0600 file (PRD §6).
 *
 * This exists only for machines with no working keychain — a headless CI box, a Linux
 * container without libsecret. It stores secrets in plaintext, which is precisely what this
 * product set out to eliminate, so it is **opt-in and never selected automatically**:
 * constructing it requires passing `allowInsecureFileStore: true`, and it reports a warning
 * the caller is expected to show.
 */

import * as fs from 'fs';
import * as path from 'path';
import { userConfigDir } from '../sandboxes';
import type { CredentialAccount, CredentialStore } from './types';

export interface FileCredentialStoreOptions {
  /** Explicit acknowledgement that secrets will be written to disk in plaintext. */
  allowInsecureFileStore: boolean;
  /** Override the file location. Defaults to `~/.dw-json-manager/credentials.json`. */
  file?: string;
  /** Home directory override, for tests. */
  homeDir?: string;
}

/** Shown to the user the first time this store is used. */
export const INSECURE_STORE_WARNING =
  'Credentials are being stored in a plaintext file because no OS keychain is available. ' +
  'The file is readable only by your user account, but it is not encrypted.';

export class FileCredentialStore implements CredentialStore {
  readonly file: string;
  readonly warning = INSECURE_STORE_WARNING;

  constructor(options: FileCredentialStoreOptions) {
    if (!options.allowInsecureFileStore) {
      throw new Error(
        'Refusing to store credentials in a plaintext file. ' +
          'Pass allowInsecureFileStore: true to acknowledge this explicitly.',
      );
    }
    this.file = options.file ?? path.join(userConfigDir(options.homeDir), 'credentials.json');
  }

  async get(account: CredentialAccount): Promise<string | undefined> {
    const secrets = this.read();
    const secret = secrets[account];
    return typeof secret === 'string' ? secret : undefined;
  }

  async set(account: CredentialAccount, secret: string): Promise<void> {
    const secrets = this.read();
    secrets[account] = secret;
    this.write(secrets);
  }

  async delete(account: CredentialAccount): Promise<void> {
    const secrets = this.read();
    if (account in secrets) {
      delete secrets[account];
      this.write(secrets);
    }
  }

  private read(): Record<string, unknown> {
    let text: string;
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return {};
      }
      throw error;
    }

    try {
      const parsed: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
      return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      // A corrupt store must not wedge the tool; treat it as empty and let it be rewritten.
      return {};
    }
  }

  private write(secrets: Record<string, unknown>): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });

    // Create with 0600 from the outset so the secret is never briefly world-readable.
    const handle = fs.openSync(this.file, 'w', 0o600);
    try {
      fs.writeFileSync(handle, `${JSON.stringify(secrets, null, 2)}\n`, 'utf8');
    } finally {
      fs.closeSync(handle);
    }

    // `mode` on open is ignored when the file already existed, so enforce it explicitly.
    // chmod is a no-op on Windows, where DPAPI-backed storage is the real answer.
    if (process.platform !== 'win32') {
      fs.chmodSync(this.file, 0o600);
    }
  }
}
