/**
 * What is stored for signing in to each sandbox, and which of it is used.
 *
 * Two different things can sit in the `password` field of `dw.json`. A Business Manager
 * password belongs to a person and is the same everywhere they use it. An access key belongs to
 * one person on *one sandbox* and runs out a year after it was made. Once a WebDAV key exists the sandbox stops accepting the password for uploads, so writing one over
 * the other breaks them — and a few failed tries lock the account out.
 *
 * So they are filed separately. Changing a password cannot reach a key, whatever any window of
 * VS Code believes, because it writes to a different place.
 */

import {
  type Sandbox,
  type CredentialStore,
  credentialAccount,
  shortenHostname,
} from '@dw-json-manager/core';
import type { Session } from './session';
import { knownUsername } from './usernames';

export type Ready = Session & { kind: 'ready' };

/** A WebDAV access key. */
export interface StoredKey {
  value: string;
  /** When it was saved here. Absent for one that was first stored as a password. */
  savedAt?: Date;
}

/** One person's sign-in to one sandbox. */
export interface SignInTarget {
  sandbox: Sandbox;
  username: string;
  /** Where the password is filed; the key is filed beside it. */
  account: string;
  /** Nobody has said who signs in here, so this is who signs in to the sandbox in use. */
  assumed?: true;
}

function keyAccount(account: string): string {
  return `webdav-key:${account}`;
}

export async function readKey(
  secrets: CredentialStore,
  account: string,
): Promise<StoredKey | undefined> {
  const text = await secrets.get(keyAccount(account));
  if (text === undefined) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(text) as { value?: unknown; savedAt?: unknown };
    if (typeof parsed.value !== 'string' || parsed.value === '') {
      return undefined;
    }
    const savedAt = typeof parsed.savedAt === 'string' ? new Date(parsed.savedAt) : undefined;
    return {
      value: parsed.value,
      ...(savedAt === undefined || Number.isNaN(savedAt.getTime()) ? {} : { savedAt }),
    };
  } catch {
    return undefined;
  }
}

export async function saveKey(
  secrets: CredentialStore,
  account: string,
  key: StoredKey,
): Promise<void> {
  await secrets.set(
    keyAccount(account),
    JSON.stringify({ value: key.value, savedAt: key.savedAt?.toISOString() }),
  );
}

export async function forgetKey(
  secrets: CredentialStore,
  account: string,
): Promise<void> {
  await secrets.delete(keyAccount(account));
}

/** What uploads to this sandbox sign in with. A key wins, because the sandbox insists on it. */
export async function signInFor(
  secrets: CredentialStore,
  account: string,
): Promise<{ kind: 'key' | 'password'; value: string } | undefined> {
  const key = await readKey(secrets, account);
  if (key !== undefined) {
    return { kind: 'key', value: key.value };
  }
  const password = await secrets.get(account);
  return password === undefined ? undefined : { kind: 'password', value: password };
}

/**
 * Every sandbox there could be a sign-in for: the list, and the one in use if it is not in it.
 *
 * `username` is empty for an entry nobody has given one, since there is nowhere to file a
 * secret for it yet.
 */
export function signInTargets(session: Ready): SignInTarget[] {
  const sandboxes = [...session.sandboxes];
  if (session.hostname !== undefined && session.active === undefined) {
    sandboxes.unshift({
      id: shortenHostname(session.hostname),
      hostname: session.hostname,
      protected: false,
      source: 'project',
    });
  }
  return sandboxes.map((sandbox) => {
    const known = knownUsername(sandbox, session);
    const username = known ?? session.username ?? '';
    return {
      sandbox,
      username,
      account: credentialAccount(username, sandbox.hostname),
      ...(known === undefined && username !== '' ? { assumed: true as const } : {}),
    };
  });
}

/** How long before a key runs out it is worth saying so. */
const SOON_MS = 14 * 24 * 60 * 60 * 1000;

export interface Expiry {
  state: 'fine' | 'soon' | 'past' | 'unknown';
  text: string;
}

/**
 * When a key runs out, as far as can be known.
 *
 * Salesforce gives a key a year and does not write the date in it. The only date known here is
 * when it was saved, which cannot be earlier than when it was made — hence "by".
 */
export function expiryOf(key: StoredKey, now = new Date()): Expiry {
  if (key.savedAt === undefined) {
    return { state: 'unknown', text: 'Expiry date not known' };
  }
  const by = new Date(key.savedAt);
  by.setFullYear(by.getFullYear() + 1);
  const date = by.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const left = by.getTime() - now.getTime();
  if (left <= 0) {
    return { state: 'past', text: `Expired by ${date}` };
  }
  return { state: left <= SOON_MS ? 'soon' : 'fine', text: `Expires by ${date}` };
}
