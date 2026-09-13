/**
 * Editing a sandbox list without hand-editing JSON (R5).
 *
 * `sandboxes.json` is typically committed and shared, so a teammate may have added comments
 * or a deliberate layout. Edits go through `jsonc-parser` for the same reason `dw.json` does:
 * append and remove one element, leave everything else alone.
 */

import * as fs from 'fs';
import * as path from 'path';
import { applyEdits, modify, type FormattingOptions } from 'jsonc-parser';
import { parseDwJson } from './dwjson';
import { normalizeHostname } from './hostname';

/** A sandbox as written to the file: no `source`, and only the fields the user set. */
export interface SandboxInput {
  id: string;
  label?: string;
  hostname: string;
  codeVersion?: string;
  username?: string;
  protected?: boolean;
}

const EMPTY_LIST = '{\n  "sandboxes": []\n}\n';

function detectFormatting(text: string): FormattingOptions {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  for (const line of text.split(/\r?\n/)) {
    const match = /^([ \t]+)\S/.exec(line);
    if (match) {
      const whitespace = match[1] as string;
      return whitespace.startsWith('\t')
        ? { tabSize: 4, insertSpaces: false, eol }
        : { tabSize: whitespace.length, insertSpaces: true, eol };
    }
  }
  return { tabSize: 2, insertSpaces: true, eol };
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
  if (entry.protected === true) {
    value['protected'] = true;
  }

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
  /** Storefronts, replacing the whole list. `null` clears it. */
  sites?: string[] | null;
  protected?: boolean;
}

/** Fields in the order they appear in an entry, so edits do not shuffle the file around. */
const EDITABLE_FIELDS: ReadonlyArray<keyof SandboxChanges> = [
  'label',
  'hostname',
  'codeVersion',
  'username',
  'sites',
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
    let stored: string | boolean | string[] | undefined;
    if (field === 'hostname') {
      stored = normalizeHostname(value as string);
    } else {
      stored = value ?? undefined;
    }

    const edits = modify(result, ['sandboxes', index, field], stored, { formattingOptions });
    result = applyEdits(result, edits);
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
