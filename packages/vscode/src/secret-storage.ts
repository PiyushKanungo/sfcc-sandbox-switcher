/**
 * `CredentialStore` backed by VS Code's `SecretStorage` (R6, R7).
 *
 * This is the reason the extension works on a locked-down machine where the CLI may not:
 * `SecretStorage` runs in-process via Electron's `safeStorage` (DPAPI on Windows, the login
 * keychain on macOS, libsecret on Linux). No child process, no native module, no admin rights
 * — nothing for EDR, AppLocker or Constrained Language Mode to block.
 */

import type { CredentialAccount, CredentialStore } from '@dw-json-manager/core';
import type * as vscode from 'vscode';

/** Namespace stored keys so they cannot collide with another extension's secrets. */
const KEY_PREFIX = 'dw-json-manager:';

export class SecretStorageCredentialStore implements CredentialStore {
  constructor(private readonly secrets: vscode.SecretStorage) {}

  async get(account: CredentialAccount): Promise<string | undefined> {
    return this.secrets.get(KEY_PREFIX + account);
  }

  async set(account: CredentialAccount, secret: string): Promise<void> {
    await this.secrets.store(KEY_PREFIX + account, secret);
  }

  async delete(account: CredentialAccount): Promise<void> {
    await this.secrets.delete(KEY_PREFIX + account);
  }
}
