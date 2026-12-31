/**
 * Editing a sandbox list without hand-editing JSON (R5).
 *
 * `sandboxes.json` is typically committed and shared, so a teammate may have added comments
 * or a deliberate layout. Edits go through `jsonc-parser` for the same reason `dw.json` does:
 * append and remove one element, leave everything else alone.
 */

import * as fs from 'fs';
import * as path from 'path';
import {
  applyEdits,
  findNodeAtLocation,
  modify,
  parseTree,
  type FormattingOptions,
  type Node,
} from 'jsonc-parser';
import { parseDwJson } from './dwjson';
import { normalizeHostname } from './hostname';
import { insertTopLevelProperty, setProperty } from './json-edit';
import { serializeStorefronts, type Storefront } from './sandboxes';

/** A sandbox as written to the file: no `source`, and only the fields the user set. */
export interface SandboxInput {
  id: string;
  label?: string;
  hostname: string;
  codeVersion?: string;
  username?: string;
  /** Separate address for file access, for the few instances that have one. */
  webdavHostname?: string;
  /** Per-site addresses this instance answers on, when it is not the standard one. */
  aliases?: Record<string, string>;
  protected?: boolean;
}

const EMPTY_LIST = '{\n  "sandboxes": []\n}\n';

/**
 * Formatting for an edit to a sandbox list.
 *
 * `keepLines` matters more here than it does in `dw.json`: this file is typically committed
 * and shared, so reflowing entries nobody touched turns "add one sandbox" into a diff across
 * the whole list. It was missing, and the test named "preserves a teammate's comments and
 * formatting" asserted only the comment — so the reflow went unnoticed.
 */
function detectFormatting(text: string): FormattingOptions {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  for (const line of text.split(/\r?\n/)) {
    const match = /^([ \t]+)\S/.exec(line);
    if (match) {
      const whitespace = match[1] as string;
      return whitespace.startsWith('\t')
        ? { tabSize: 4, insertSpaces: false, eol, keepLines: true }
        : { tabSize: whitespace.length, insertSpaces: true, eol, keepLines: true };
    }
  }
  return { tabSize: 2, insertSpaces: true, eol, keepLines: true };
}

/** Read a list file, or the text of an empty list when it does not exist yet. */
function readListText(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return EMPTY_LIST;
    }
    throw error;
  }
}

/** Parse the `sandboxes` array, tolerating a file that has none yet. */
function readEntries(text: string, file: string): Array<{ id?: unknown }> {
  const parsed = parseDwJson(text, file) as { sandboxes?: unknown };
  return Array.isArray(parsed.sandboxes) ? (parsed.sandboxes as Array<{ id?: unknown }>) : [];
}

function writeListText(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // UTF-8 without a BOM, for the same reason as dw.json (PRD §7).
  fs.writeFileSync(file, text, 'utf8');
}

/**
 * Append an entry to the `sandboxes` array without reformatting the entries already there.
 *
 * Same trap as `dw.json`: `modify()` is precise when it replaces a value, but its formatting
 * range for an *insert* covers the element before it, so adding one sandbox rewrote a
 * teammate's compact `{ "id": "dev", … }` across five lines. `keepLines` does not prevent it.
 * On a file that is usually committed, that turns a one-line change into a whole-file diff.
 *
 * @returns the new text, or undefined when there is no array to append to — the caller has a
 *   better error for that than anything this could raise.
 */
function appendEntryText(text: string, value: Record<string, unknown>): string | undefined {
  const root = parseTree(text);
  const array = root === undefined ? undefined : findNodeAtLocation(root, ['sandboxes']);
  if (array?.type !== 'array') {
    return undefined;
  }

  const formatting = detectFormatting(text);
  const eol = formatting.eol ?? '\n';
  const tabSize = formatting.tabSize ?? 2;
  const spaces = formatting.insertSpaces === true;
  const unit = spaces ? ' '.repeat(tabSize) : '\t';
  const children: Node[] = array.children ?? [];

  /**
   * The entry on one line, spaced the way a hand-written one-liner is.
   *
   * `JSON.stringify` alone would produce `{"id":"qa",…}`, which is correct but visibly not
   * what the line above it looks like.
   */
  const compact = (entry: Record<string, unknown>): string =>
    `{ ${Object.entries(entry)
      .map(([key, item]) => `${JSON.stringify(key)}: ${JSON.stringify(item)}`)
      .join(', ')} }`;

  /** The entry across several lines, indented to sit where its neighbours sit. */
  const expanded = (indent: string): string =>
    JSON.stringify(value, undefined, spaces ? tabSize : '\t')
      .split('\n')
      .join(eol + indent);

  if (children.length === 0) {
    const open = text.indexOf('[', array.offset);
    const close = text.indexOf(']', open);
    const outer = /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', array.offset) + 1))?.[0] ?? '';
    const indent = `${outer}${unit}`;

    // An array written as `[]` gains its first entry on its own line, which is what every
    // list looks like once it holds something.
    return `${text.slice(0, open + 1)}${eol}${indent}${expanded(
      indent,
    )}${eol}${outer}${text.slice(close)}`;
  }

  const last = children[children.length - 1] as Node;
  const end = last.offset + last.length;
  const lineStart = text.lastIndexOf('\n', last.offset) + 1;
  const indent = /^[ \t]*/.exec(text.slice(lineStart, last.offset))?.[0] ?? '';

  // Match the neighbours in both respects, separately: whether entries live on their own
  // lines, and whether an entry is written compactly. A team that keeps one sandbox per line
  // gets another one-liner, rather than a five-line block wedged in among them.
  const arrayIsInline = !text.slice(array.offset, end).includes('\n');
  const lastIsCompact = !text.slice(last.offset, end).includes('\n');
  const rendered = lastIsCompact ? compact(value) : expanded(indent);

  return arrayIsInline
    ? `${text.slice(0, end)}, ${rendered}${text.slice(end)}`
    : `${text.slice(0, end)},${eol}${indent}${rendered}${text.slice(end)}`;
}

/**
 * Add a sandbox to a list file, creating the file if needed.
 *
 * @throws {Error} if the id is already present — replacing silently would lose whatever the
 *   existing entry held.
 */
export function addSandbox(file: string, entry: SandboxInput): void {
  const text = readListText(file);
  const entries = readEntries(text, file);

  if (entries.some((existing) => existing.id === entry.id)) {
    throw new Error(`A sandbox with id "${entry.id}" is already in this list.`);
  }

  // Normalise before storing so the file holds canonical hostnames.
  const value: Record<string, unknown> = {
    id: entry.id,
    hostname: normalizeHostname(entry.hostname),
  };
  if (entry.label !== undefined) {
    value['label'] = entry.label;
  }
  if (entry.codeVersion !== undefined) {
    value['codeVersion'] = entry.codeVersion;
  }
  if (entry.username !== undefined) {
    value['username'] = entry.username;
  }
  if (entry.webdavHostname !== undefined) {
    value['webdavHostname'] = normalizeHostname(entry.webdavHostname);
  }
  if (entry.aliases !== undefined && Object.keys(entry.aliases).length > 0) {
    value['aliases'] = entry.aliases;
  }
  if (entry.protected === true) {
    value['protected'] = true;
  }

  const appended = appendEntryText(text, value);
  if (appended !== undefined) {
    writeListText(file, appended);
    return;
  }

  // No usable array — a fresh file, or one whose `sandboxes` is the wrong shape. `modify()`
  // builds the structure, and there is nothing already formatted to disturb.
  const formattingOptions = detectFormatting(text);
  const edits = modify(text, ['sandboxes', entries.length], value, { formattingOptions });
  writeListText(file, applyEdits(text, edits));
}

/**
 * Fields that may be changed on an existing entry.
 *
 * `null` clears an optional field, which is different from omitting it: omitting means "leave
 * as it is", and there would otherwise be no way to un-set a code version once given one.
 */
export interface SandboxChanges {
  label?: string | null;
  hostname?: string;
  codeVersion?: string | null;
  username?: string | null;
  webdavHostname?: string | null;
  /** Per-site addresses for this instance, replacing the whole map. `null` clears it. */
  aliases?: Record<string, string> | null;
  protected?: boolean;
}

/** Fields in the order they appear in an entry, so edits do not shuffle the file around. */
const EDITABLE_FIELDS: ReadonlyArray<keyof SandboxChanges> = [
  'label',
  'hostname',
  'codeVersion',
  'username',
  'webdavHostname',
  'aliases',
  'protected',
];

/**
 * Change fields on an existing sandbox (R5).
 *
 * Each field is edited individually so the rest of the entry — and the rest of the file —
 * keeps its formatting, exactly as `dw.json` edits do.
 *
 * @returns true if the entry was found and updated, false if the id was not present.
 * @throws {Error} if a supplied hostname cannot be read.
 */
export function updateSandbox(file: string, id: string, changes: SandboxChanges): boolean {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw error;
  }

  const entries = readEntries(text, file);
  const index = entries.findIndex((existing) => existing.id === id);
  if (index === -1) {
    return false;
  }

  const formattingOptions = detectFormatting(text);
  let result = text;

  for (const field of EDITABLE_FIELDS) {
    if (!(field in changes)) {
      continue;
    }
    const value = changes[field];
    if (value === undefined) {
      continue;
    }

    // Normalise before storing, so the file always holds canonical hostnames.
    // `null` means "clear this field", which jsonc-parser expresses as `undefined`.
    let stored: string | boolean | Record<string, string> | undefined;
    if (field === 'hostname' || (field === 'webdavHostname' && value !== null)) {
      stored = normalizeHostname(value as string);
    } else if (field === 'aliases') {
      const aliases = value as Record<string, string> | null;
      // An empty map means the same as none, so the key goes rather than being left as `{}`.
      stored = aliases === null || Object.keys(aliases).length === 0 ? undefined : aliases;
    } else {
      stored = (value as string | boolean | null) ?? undefined;
    }

    // `modify()` reformats both halves of this: inserting a key reformats the property before
    // it — and inside a one-line entry, the whole entry — while replacing a value reformats
    // the value. Adding an `aliases` map to a compact `{ "id": "dev", … }` broke that line
    // open, and updating one broke it open again. Splicing keeps the change to the bytes we
    // mean to change.
    if (stored === undefined) {
      result = applyEdits(
        result,
        modify(result, ['sandboxes', index, field], stored, { formattingOptions }),
      );
    } else {
      result = setProperty(result, ['sandboxes', index], field, stored, {
        eol: text.includes('\r\n') ? '\r\n' : '\n',
        indent: {
          insertSpaces: formattingOptions.insertSpaces === true,
          tabSize: formattingOptions.tabSize ?? 2,
        },
      });
    }
  }

  writeListText(file, result);
  return true;
}

/**
 * Remove a sandbox by id.
 *
 * @returns true if an entry was removed, false if the id was not present.
 */
export function removeSandbox(file: string, id: string): boolean {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw error;
  }

  const entries = readEntries(text, file);
  const index = entries.findIndex((existing) => existing.id === id);
  if (index === -1) {
    return false;
  }

  const formattingOptions = detectFormatting(text);
  const edits = modify(text, ['sandboxes', index], undefined, { formattingOptions });
  writeListText(file, applyEdits(text, edits));
  return true;
}

/**
 * Set the list-wide storefronts, shared by every sandbox in the file.
 *
 * Written once at the top level rather than copied onto each entry, because that is what it
 * means: the project's sites, not this instance's. Copying would also make adding a site an
 * edit to every entry in a committed file.
 *
 * @param sites the new list, or `null`/empty to remove the key entirely rather than leave
 *   `"sites": []` behind.
 */
export function setSharedStorefronts(file: string, sites: Storefront[] | null): void {
  const text = readListText(file);
  const formattingOptions = detectFormatting(text);
  const value = sites === null || sites.length === 0 ? undefined : serializeStorefronts(sites);

  const root = parseTree(text);
  const present = root !== undefined && findNodeAtLocation(root, ['sites']) !== undefined;

  if (value === undefined || present) {
    // Removing, or replacing what is already there — both are `modify()`'s precise case.
    writeListText(file, applyEdits(text, modify(text, ['sites'], value, { formattingOptions })));
    return;
  }

  writeListText(
    file,
    insertTopLevelProperty(text, 'sites', value, text.includes('\r\n') ? '\r\n' : '\n', {
      insertSpaces: formattingOptions.insertSpaces === true,
      tabSize: formattingOptions.tabSize ?? 2,
    }),
  );
}
