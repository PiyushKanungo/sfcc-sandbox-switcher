/**
 * Which sandbox each tool that reads `dw.json` ends up on, and how to move them together.
 *
 * One file, two readings. Prophet and most older tools read the top-level fields. Salesforce's
 * B2C tools read the entry of a `configs` list marked `"active": true`, and only fall back to
 * the top level when there is none. A switch that writes one place leaves the other tool on the
 * previous sandbox with nothing to say so, which is the failure this product exists to prevent.
 *
 * The rules here were read from each tool's source and then checked against the real tools;
 * `docs/dw-json-formats-spec.md` records both.
 */

import {
  type DwJson,
  parseDwJson,
  patchDwJson,
  readDwJson,
  writeDwJson,
} from './dwjson';
import { normalizeHostname } from './hostname';
import { type InsertOptions, removeProperty, renameProperty, setProperty } from './json-edit';

/** A connection field that tools spell in more than one way. */
type Field = 'hostname' | 'codeVersion' | 'webdavHostname';

/**
 * Accepted spellings, the one every tool understands first.
 *
 * Prophet's `version` is deliberately absent. Salesforce's tools ignore it, so treating it as
 * a spelling of `code-version` would claim an agreement that does not exist.
 */
const SPELLINGS: Record<Field, readonly string[]> = {
  hostname: ['hostname', 'server'],
  codeVersion: ['code-version', 'codeVersion'],
  webdavHostname: [
    'webdav-hostname',
    'webdavHostname',
    'webdav-server',
    'secure-server',
    'secureHostname',
  ],
};

type Entry = Record<string, unknown>;

/** Where one tool would connect. */
export interface ToolTarget {
  hostname: string;
  codeVersion?: string;
}

/** What `dw.json` says, once every way of saying it has been read. */
export interface DwJsonTargets {
  hostname?: string;
  codeVersion?: string;
  username?: string;
  /** Separate address for file access. Salesforce's tools use it for uploads. */
  webdavHostname?: string;
  /**
   * Set when Salesforce's tools would use a different sandbox, or a different code version of
   * the same one, from the one reported above.
   */
  salesforce?: ToolTarget;
}

/** A sandbox written in the `configs` list. */
export interface ConfigEntry {
  name?: string;
  hostname: string;
  codeVersion?: string;
  username?: string;
  password?: string;
  webdavHostname?: string;
  /** The entry carries Salesforce Safety Mode settings, so somebody considers it sensitive. */
  guarded: boolean;
}

/** What to point `dw.json` at. */
export interface SwitchPatch {
  hostname: string;
  username: string;
  password: string;
  codeVersion?: string;
  /** Null takes it out of the file. Left out, one written for this sandbox stays. */
  webdavHostname?: string | null;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/** Read a field, taking the first spelling in the file as Salesforce's tools do. */
function readField(entry: Entry, field: Field): string | undefined {
  const key = Object.keys(entry).find((candidate) => SPELLINGS[field].includes(candidate));
  return key === undefined ? undefined : text(entry[key]);
}

/** Normalise for comparison. Never throws: an odd hostname must still be shown truthfully. */
function comparable(hostname: string): string {
  try {
    return normalizeHostname(hostname);
  } catch {
    return hostname.trim().toLowerCase();
  }
}

/** The `configs` entries with their positions. Anything that is not an object is skipped. */
function entriesOf(root: Entry): Array<{ index: number; entry: Entry }> {
  const configs = root['configs'];
  if (!Array.isArray(configs)) {
    return [];
  }
  return (configs as unknown[]).flatMap((entry, index) =>
    entry !== null && typeof entry === 'object' && !Array.isArray(entry)
      ? [{ index, entry: entry as Entry }]
      : [],
  );
}

/** The object Salesforce's tools would read, following their selection order. */
function salesforceEntry(root: Entry): Entry | undefined {
  const active = entriesOf(root).find(({ entry }) => entry['active'] === true)?.entry;
  if (active !== undefined) {
    // They look the active entry up again by name, and check the top level first.
    const name = text(active['name']);
    return name !== undefined && root['name'] === name ? root : active;
  }
  return root['active'] === false ? undefined : root;
}

function targetOf(entry: Entry, hostname: string | undefined, codeVersion: string | undefined) {
  return {
    ...(hostname === undefined ? {} : { hostname: comparable(hostname) }),
    ...(codeVersion === undefined ? {} : { codeVersion }),
    ...(text(entry['username']) === undefined ? {} : { username: text(entry['username']) }),
  };
}

/**
 * Work out where `dw.json` points.
 *
 * The top level is reported first because it is what Prophet uploads to. When only Salesforce's
 * tools can read the file, their answer is the answer. When both can and they differ, the
 * difference is reported rather than resolved: picking one would hide the other.
 */
export function readTargets(dwJson: DwJson | undefined): DwJsonTargets {
  if (dwJson === undefined) {
    return {};
  }
  const root = dwJson as Entry;

  const topLevel = targetOf(
    root,
    text(root['hostname']),
    text(root['code-version']) ?? text(root['version']),
  );
  const selected = salesforceEntry(root);
  const salesforce =
    selected === undefined
      ? {}
      : targetOf(selected, readField(selected, 'hostname'), readField(selected, 'codeVersion'));
  const webdavHostname =
    selected === undefined ? undefined : readField(selected, 'webdavHostname');

  const shown = topLevel.hostname === undefined ? salesforce : topLevel;
  if (shown.hostname === undefined) {
    return {};
  }

  const sameHost = salesforce.hostname === undefined || salesforce.hostname === shown.hostname;
  // A version only one side states is not a disagreement: Salesforce's tools ask the instance
  // for its active version when the file does not say.
  const sameVersion =
    salesforce.codeVersion === undefined ||
    shown.codeVersion === undefined ||
    salesforce.codeVersion === shown.codeVersion;
  const codeVersion = shown.codeVersion ?? (sameHost ? salesforce.codeVersion : undefined);
  const username = shown.username ?? (sameHost ? salesforce.username : undefined);

  return {
    hostname: shown.hostname,
    ...(codeVersion === undefined ? {} : { codeVersion }),
    ...(username === undefined ? {} : { username }),
    ...(webdavHostname === undefined ? {} : { webdavHostname: comparable(webdavHostname) }),
    ...(sameHost && sameVersion
      ? {}
      : {
          salesforce: {
            hostname: salesforce.hostname as string,
            ...(salesforce.codeVersion === undefined
              ? {}
              : { codeVersion: salesforce.codeVersion }),
          },
        }),
  };
}

/** Read one entry, or undefined when it has no address that can be used. */
function describeEntry(entry: Entry): ConfigEntry | undefined {
  const raw = readField(entry, 'hostname');
  if (raw === undefined) {
    return undefined;
  }
  let hostname: string;
  try {
    hostname = normalizeHostname(raw);
  } catch {
    return undefined;
  }

  const name = text(entry['name']);
  const codeVersion = readField(entry, 'codeVersion');
  const webdavHostname = readField(entry, 'webdavHostname');
  const username = text(entry['username']);
  const password = text(entry['password']);
  return {
    hostname,
    ...(name === undefined ? {} : { name }),
    ...(codeVersion === undefined ? {} : { codeVersion }),
    ...(username === undefined ? {} : { username }),
    ...(password === undefined ? {} : { password }),
    ...(webdavHostname === undefined ? {} : { webdavHostname: comparable(webdavHostname) }),
    guarded: entry['safety'] !== undefined && entry['safety'] !== null,
  };
}

/** The sandboxes written in the file's `configs` list. */
export function readConfigEntries(dwJson: DwJson): ConfigEntry[] {
  return entriesOf(dwJson as Entry).flatMap(({ entry }) => describeEntry(entry) ?? []);
}

/** The top level, which is what Prophet signs in with and what a switch replaces. */
export function readTopLevel(dwJson: DwJson): ConfigEntry | undefined {
  return describeEntry(dwJson);
}

/**
 * The top-level sandbox, when nothing in `configs` repeats it.
 *
 * A switch overwrites the top level, so whatever only it knows is about to be lost.
 */
export function readTopLevelOnly(dwJson: DwJson): ConfigEntry | undefined {
  const top = describeEntry(dwJson);
  return top === undefined ||
    readConfigEntries(dwJson).some((entry) => entry.hostname === top.hostname)
    ? undefined
    : top;
}

/**
 * Entries in `configs` that cannot be used, described by position.
 *
 * Position only, never the value: something that is not an address could be anything,
 * including a password pasted into the wrong field (R13). An entry with no address at all is
 * not a problem. Salesforce's tools allow entries that only hold API settings.
 */
export function configProblems(dwJson: DwJson, file: string): string[] {
  const configs = (dwJson as Entry)['configs'];
  if (configs === undefined) {
    return [];
  }
  if (!Array.isArray(configs)) {
    return [`${file}: "configs" must be an array; ignoring it.`];
  }
  return (configs as unknown[]).flatMap((entry, index) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      return [`${file}: sandbox ${index + 1} in "configs" is not an object.`];
    }
    return readField(entry as Entry, 'hostname') !== undefined &&
      describeEntry(entry as Entry) === undefined
      ? [`${file}: the address of sandbox ${index + 1} in "configs" could not be read.`]
      : [];
  });
}

type Path = ReadonlyArray<string | number>;

/** Applies edits one at a time, re-reading between them so positions are never stale. */
class Editor {
  constructor(
    public text: string,
    private readonly options: InsertOptions,
  ) {}

  /** The current value of the object at `path`. */
  read(path: Path): Entry {
    let value: unknown = parseDwJson(this.text);
    for (const segment of path) {
      value = (value as Record<string | number, unknown>)[segment];
    }
    return value as Entry;
  }

  /** Set a value, leaving the text alone when it already says so. */
  set(path: Path, key: string, value: string | boolean): void {
    if (this.read(path)[key] !== value) {
      this.text = setProperty(this.text, path, key, value, this.options);
    }
  }

  remove(path: Path, key: string): void {
    this.text = removeProperty(this.text, path, key);
  }

  /**
   * Set a field that has several spellings, leaving exactly one behind.
   *
   * Two spellings of one field is how a switch goes half unnoticed: each tool reads the one it
   * knows, and they stop agreeing the moment only one is updated.
   */
  setField(path: Path, field: Field, value: string | undefined): void {
    const canonical = SPELLINGS[field][0] as string;
    const present = Object.keys(this.read(path)).filter((key) => SPELLINGS[field].includes(key));
    const keep =
      value === undefined ? undefined : present.includes(canonical) ? canonical : present[0];

    for (const key of present) {
      if (key !== keep) {
        this.remove(path, key);
      }
    }
    if (value === undefined) {
      return;
    }
    if (keep !== undefined && keep !== canonical) {
      this.text = renameProperty(this.text, path, keep, canonical);
    }
    this.set(path, canonical, value);
  }
}

/** Whether an object is this person's, or nobody's in particular. */
function belongsTo(entry: Entry, username: string): boolean {
  const own = text(entry['username']);
  return own === undefined || own.trim().toLowerCase() === username.trim().toLowerCase();
}

/**
 * Pick the entry to activate when more than one has the target's address.
 *
 * One that signs in as somebody else is never picked. It is a different login to the same
 * sandbox, such as a build server's, and activating it would write over the only copy.
 */
function matchingEntry(
  root: Entry,
  hostname: string,
  username: string,
): { index: number; entry: Entry } | undefined {
  const matches = entriesOf(root).filter(({ entry }) => {
    const candidate = readField(entry, 'hostname');
    return (
      candidate !== undefined && comparable(candidate) === hostname && belongsTo(entry, username)
    );
  });
  const named = matches.filter(({ entry }) => text(entry['username']) !== undefined);
  const best = named.length > 0 ? named : matches;
  return best.find(({ entry }) => entry['active'] === true) ?? best[0];
}

/**
 * Point every tool that reads `dw.json` at one sandbox.
 *
 * Only what has to change does. A file with neither a `configs` list nor alternative spellings
 * gets exactly the edit it always did.
 */
export function switchDwJson(
  source: string,
  patch: SwitchPatch,
  options: InsertOptions,
): string {
  const root = parseDwJson(source) as Entry;
  const target = comparable(patch.hostname);
  const before = readTargets(root);
  const match = matchingEntry(root, target, patch.username);
  // Its code version and upload address belong to the sandbox, whoever signs in to it.
  const details =
    match?.entry ??
    entriesOf(root).find(({ entry }) => comparable(readField(entry, 'hostname') ?? '') === target)
      ?.entry;
  const editor = new Editor(source, options);

  const previous = readField(root, 'hostname');
  const moved = previous === undefined || comparable(previous) !== target;

  // The top level, for Prophet and everything else that predates `configs`. The version it
  // already has comes last and is usually no edit at all; it matters when it is written in a
  // spelling Prophet does not read, or only inside the entry being switched away from.
  const codeVersion =
    patch.codeVersion ??
    (details === undefined ? undefined : readField(details, 'codeVersion')) ??
    text(root['code-version']) ??
    readField(root, 'codeVersion') ??
    (text(root['version']) === undefined ? before.codeVersion : undefined);
  editor.setField([], 'hostname', patch.hostname);
  if (codeVersion !== undefined) {
    editor.setField([], 'codeVersion', codeVersion);
  }
  editor.text = patchDwJson(
    editor.text,
    { username: patch.username, password: patch.password },
    options,
  );

  // An upload address belongs to one sandbox. Left behind, it sends Salesforce's tools to the
  // previous one even though the hostname beside it is right.
  const webdavHostname =
    patch.webdavHostname === null
      ? undefined
      : (patch.webdavHostname ??
        (details === undefined ? undefined : readField(details, 'webdavHostname')) ??
        (moved ? undefined : readField(root, 'webdavHostname')));
  editor.setField([], 'webdavHostname', webdavHostname);

  // A name is a promise about which sandbox this is. Asking Salesforce's CLI for "dev" must
  // fail rather than reach whatever the top level points at now. It also has to go when it
  // matches the entry being activated, because a lookup by name tries the top level first.
  if (
    root['name'] !== undefined &&
    (moved || root['name'] === match?.entry['name'])
  ) {
    editor.remove([], 'name');
  }

  for (const { index, entry } of entriesOf(root)) {
    if (index !== match?.index && entry['active'] === true) {
      editor.set(['configs', index], 'active', false);
    }
  }

  if (match === undefined) {
    if (root['active'] === false) {
      editor.set([], 'active', true);
    }
    return editor.text;
  }

  if (root['active'] === true) {
    editor.set([], 'active', false);
  }
  const at: Path = ['configs', match.index];
  editor.set(at, 'active', true);
  if (patch.codeVersion !== undefined) {
    editor.setField(at, 'codeVersion', patch.codeVersion);
  }
  if (patch.webdavHostname !== undefined) {
    editor.setField(at, 'webdavHostname', patch.webdavHostname ?? undefined);
  }
  // Refreshed where they are already written, never introduced: an entry without a password is
  // usually one whose owner signs in through the browser.
  if (match.entry['username'] !== undefined) {
    editor.set(at, 'username', patch.username);
  }
  if (match.entry['password'] !== undefined) {
    editor.set(at, 'password', patch.password);
  }
  return editor.text;
}

/** Replace the password wherever the file holds one for this person on this sandbox. */
export function updateDwJsonPassword(
  source: string,
  account: { hostname: string; username: string },
  password: string,
  options: InsertOptions,
): string {
  const root = parseDwJson(source) as Entry;
  const editor = new Editor(source, options);
  const target = comparable(account.hostname);

  const topLevel = readField(root, 'hostname');
  if (
    topLevel !== undefined &&
    comparable(topLevel) === target &&
    belongsTo(root, account.username)
  ) {
    editor.text = patchDwJson(editor.text, { password }, options);
  }
  for (const { index, entry } of entriesOf(root)) {
    const own = readField(entry, 'hostname');
    if (
      own !== undefined &&
      comparable(own) === target &&
      belongsTo(entry, account.username) &&
      entry['password'] !== undefined
    ) {
      editor.set(['configs', index], 'password', password);
    }
  }
  return editor.text;
}

/**
 * Take plaintext passwords out of `configs` entries.
 *
 * Only for sandboxes whose password is safe elsewhere; checking that is the caller's job.
 */
export function removeConfigPasswords(filePath: string, hostnames: readonly string[]): void {
  const file = readDwJson(filePath);
  const editor = new Editor(file.text, { eol: file.eol, indent: file.indent });
  for (const { index, entry } of entriesOf(file.parsed)) {
    const own = readField(entry, 'hostname');
    if (own !== undefined && hostnames.includes(comparable(own))) {
      editor.remove(['configs', index], 'password');
    }
  }
  writeDwJson(filePath, editor.text);
}

/** A change worked out in full but not yet written. */
export interface PreparedSwitch {
  /** False when the file already says all of this, so nothing downstream needs restarting. */
  changed: boolean;
  write: () => void;
}

/**
 * Work out a switch without writing it.
 *
 * Split from the write so that anything still acting on the old contents can be stopped first,
 * and only when there really is something to write.
 */
export function prepareSwitch(filePath: string, patch: SwitchPatch): PreparedSwitch {
  const file = readDwJson(filePath);
  const next = switchDwJson(file.text, patch, { eol: file.eol, indent: file.indent });
  return {
    changed: next !== file.text || file.hadBom,
    write: () => writeDwJson(filePath, next),
  };
}

/** The same for a new password. Unchanged when the file signs in as somebody else. */
export function preparePasswordUpdate(
  filePath: string,
  account: { hostname: string; username: string },
  password: string,
): PreparedSwitch {
  const file = readDwJson(filePath);
  const options = { eol: file.eol, indent: file.indent };
  const next = updateDwJsonPassword(file.text, account, password, options);
  return { changed: next !== file.text, write: () => writeDwJson(filePath, next) };
}
