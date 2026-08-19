/**
 * Credential storage abstraction (R6, R7).
 *
 * `core` deliberately owns only the interface and an opt-in fallback. The real stores live
 * in the front ends, because that is where the platform APIs are: VS Code supplies
 * `SecretStorage`, and the CLI shells out to the OS keychain. Keeping the implementations
 * out of `core` is what lets `core` stay dependency-light and testable without a keychain.
 */

/**
 * A secret is keyed by `username@hostname`, so the same account on two instances — or two
 * accounts on one instance — never collide.
 */
export type CredentialAccount = string;

/** Service name registered with the OS keychain. */
export const CREDENTIAL_SERVICE = 'dw-json-manager';

/** Build the keychain account key for a target. */
export function credentialAccount(username: string, hostname: string): CredentialAccount {
  return `${username}@${hostname}`;
}

export interface CredentialStore {
  /** Retrieve a stored secret, or undefined when nothing is stored for the account. */
  get(account: CredentialAccount): Promise<string | undefined>;
  /** Store (or replace) the secret for an account. */
  set(account: CredentialAccount, secret: string): Promise<void>;
  /** Remove the secret for an account. Succeeds even when nothing was stored. */
  delete(account: CredentialAccount): Promise<void>;
}

/** An in-memory store. Useful in tests and as a null object; never persists anything. */
export class MemoryCredentialStore implements CredentialStore {
  private readonly secrets = new Map<CredentialAccount, string>();

  async get(account: CredentialAccount): Promise<string | undefined> {
    return this.secrets.get(account);
  }

  async set(account: CredentialAccount, secret: string): Promise<void> {
    this.secrets.set(account, secret);
  }

  async delete(account: CredentialAccount): Promise<void> {
    this.secrets.delete(account);
  }
}
