/**
 * The one JSON edit `jsonc-parser` does not do safely: adding a key.
 *
 * `modify()` is precise when it *replaces* a value, but when it inserts one its formatting
 * range covers the property before it — and, inside an object written on one line, the whole
 * object. That has now cost this codebase three separate bugs: adding `code-version` to a
 * `dw.json` exploded the `cartridge` array above it, adding a top-level `sites` to a
 * `sandboxes.json` would have reflowed the entire sandbox array, and adding an `aliases` map
 * to a compact entry rewrote that entry across nine lines in a committed file.
 *
 * `keepLines: true` prevents none of them. Splicing the text ourselves keeps the blast radius
 * to the characters we add, which is the whole promise this package makes about other
 * people's files.
 */

import { findNodeAtLocation, parseTree, type Node } from 'jsonc-parser';

/**
 * A value on one line, spaced the way a hand-written one is.
 *
 * `JSON.stringify` alone produces `{"a":1}`, which is correct and visibly not what the rest
 * of a hand-maintained line looks like.
 */
function compact(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => compact(item)).join(', ')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    return entries.length === 0
      ? '{}'
      : `{ ${entries.map(([k, v]) => `${JSON.stringify(k)}: ${compact(v)}`).join(', ')} }`;
  }
  return JSON.stringify(value);
}

/** Where in the document to insert, and how the file is laid out. */
export interface InsertOptions {
  eol: '\n' | '\r\n';
  indent: { insertSpaces: boolean; tabSize: number };
}

/** Indentation of the line `offset` sits on. */
function indentOfLine(text: string, offset: number): string {
  const lineStart = text.lastIndexOf('\n', offset) + 1;
  return /^[ \t]*/.exec(text.slice(lineStart, offset))?.[0] ?? '';
}

/**
 * Add a property to the object at `path`, leaving every existing byte alone.
 *
 * The new property copies the indentation of the line the last property starts on rather than
 * the file's detected indent, so it matches its actual surroundings even in a file that is
 * internally inconsistent. An object written on one line stays on one line, and its new value
 * is rendered compactly to match.
 *
 * @param path the object to add to — `[]` for the document root, or e.g.
 *   `['sandboxes', 2]` for one entry.
 * @throws {Error} if `path` does not lead to an object.
 */
export function insertProperty(
  text: string,
  path: ReadonlyArray<string | number>,
  key: string,
  value: unknown,
  { eol, indent }: InsertOptions,
): string {
  const root = parseTree(text);
  const target =
    root === undefined
      ? undefined
      : path.length === 0
        ? root
        : findNodeAtLocation(root, [...path]);
  if (target?.type !== 'object') {
    throw new Error('Expected a JSON object.');
  }

  const unit = indent.insertSpaces ? ' '.repeat(indent.tabSize) : '\t';
  const children: Node[] = target.children ?? [];

  /** The value re-indented, so nested lines sit under their key rather than at column 0. */
  const expanded = (at: string): string =>
    JSON.stringify(value, undefined, indent.insertSpaces ? indent.tabSize : '\t')
      .split('\n')
      .join(eol + at);

  const property = (rendered: string): string => `${JSON.stringify(key)}: ${rendered}`;

  if (children.length === 0) {
    const open = text.indexOf('{', target.offset);
    const close = text.indexOf('}', open);
    const outer = indentOfLine(text, target.offset);
    const at = `${outer}${unit}`;

    return text.slice(open, close).includes('\n')
      ? `${text.slice(0, open + 1)}${eol}${at}${property(expanded(at))}${eol}${outer}${text.slice(
          close,
        )}`
      : `${text.slice(0, open + 1)}${property(compact(value))}${text.slice(close)}`;
  }

  const last = children[children.length - 1] as Node;
  const end = last.offset + last.length;

  // An object written on one line keeps its shape, and so does the value we add to it.
  if (!text.slice(target.offset, end).includes('\n')) {
    return `${text.slice(0, end)}, ${property(compact(value))}${text.slice(end)}`;
  }

  const at = indentOfLine(text, last.offset);
  return `${text.slice(0, end)},${eol}${at}${property(expanded(at))}${text.slice(end)}`;
}

/** Add a property to the document's root object. */
export function insertTopLevelProperty(
  text: string,
  key: string,
  value: unknown,
  eol: '\n' | '\r\n',
  indent: { insertSpaces: boolean; tabSize: number },
): string {
  return insertProperty(text, [], key, value, { eol, indent });
}

/**
 * Set a property on the object at `path`, inserting it or replacing its value.
 *
 * The replace half matters as much as the insert half: `modify()` reformats the value it
 * replaces, so updating an `aliases` map inside a one-line entry broke that line open even
 * though the key was already there.
 *
 * @throws {Error} if `path` does not lead to an object.
 */
export function setProperty(
  text: string,
  path: ReadonlyArray<string | number>,
  key: string,
  value: unknown,
  options: InsertOptions,
): string {
  const root = parseTree(text);
  const existing =
    root === undefined ? undefined : findNodeAtLocation(root, [...path, key]);
  if (existing === undefined) {
    return insertProperty(text, path, key, value, options);
  }

  const parent =
    root === undefined
      ? undefined
      : path.length === 0
        ? root
        : findNodeAtLocation(root, [...path]);
  if (parent?.type !== 'object') {
    throw new Error('Expected a JSON object.');
  }

  const end = existing.offset + existing.length;
  const inline = !text.slice(parent.offset, end).includes('\n');
  const rendered = inline
    ? compact(value)
    : JSON.stringify(
        value,
        undefined,
        options.indent.insertSpaces ? options.indent.tabSize : '\t',
      )
        .split('\n')
        .join(options.eol + indentOfLine(text, existing.offset));

  return `${text.slice(0, existing.offset)}${rendered}${text.slice(end)}`;
}
