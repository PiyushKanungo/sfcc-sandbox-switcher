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

import {
  SyntaxKind,
  createScanner,
  findNodeAtLocation,
  parseTree,
  type Node,
} from 'jsonc-parser';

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

/** Find a property node among its siblings. */
function propertyAt(
  text: string,
  path: ReadonlyArray<string | number>,
  key: string,
): { siblings: Node[]; index: number } | undefined {
  const root = parseTree(text);
  const parent =
    root === undefined
      ? undefined
      : path.length === 0
        ? root
        : findNodeAtLocation(root, [...path]);
  const siblings = parent?.type === 'object' ? (parent.children ?? []) : [];
  const index = siblings.findIndex((node) => node.children?.[0]?.value === key);
  return index === -1 ? undefined : { siblings, index };
}

/** Offset of the comma following `from`, stepping over comments rather than into them. */
function commaAfter(text: string, from: number): number | undefined {
  const scanner = createScanner(text, true);
  scanner.setPosition(from);
  return scanner.scan() === SyntaxKind.CommaToken ? scanner.getTokenOffset() : undefined;
}

/**
 * Remove a property and the comma that went with it, leaving every other byte alone.
 *
 * `modify()` can delete, but takes any comment between the property and its neighbour along
 * with it. A comment somebody wrote is not ours to throw away.
 */
export function removeProperty(
  text: string,
  path: ReadonlyArray<string | number>,
  key: string,
): string {
  const found = propertyAt(text, path, key);
  if (found === undefined) {
    return text;
  }
  const { siblings, index } = found;
  const node = siblings[index] as Node;
  let start = node.offset;
  let end = node.offset + node.length;

  // The comma after it, or for the last property the one in front.
  const own = commaAfter(text, end);
  const previous = own === undefined ? siblings[index - 1] : undefined;
  const comma =
    own ??
    (previous === undefined ? undefined : commaAfter(text, previous.offset + previous.length));
  let rest = text;
  if (comma !== undefined) {
    rest = text.slice(0, comma) + text.slice(comma + 1);
    if (comma < start) {
      start -= 1;
      end -= 1;
    }
  }

  // Take the whole line when nothing else is on it, otherwise just the gap that is left.
  const lineStart = rest.lastIndexOf('\n', start - 1) + 1;
  const newline = rest.indexOf('\n', end);
  if (
    newline !== -1 &&
    rest.slice(lineStart, start).trim() === '' &&
    rest.slice(end, newline).trim() === ''
  ) {
    return rest.slice(0, lineStart) + rest.slice(newline + 1);
  }
  if (own === undefined) {
    while (/[ \t]/.test(rest[start - 1] ?? '')) {
      start -= 1;
    }
  } else {
    while (/[ \t]/.test(rest[end] ?? '')) {
      end += 1;
    }
  }
  return rest.slice(0, start) + rest.slice(end);
}

/** Rename a property in place, keeping its position and value. */
export function renameProperty(
  text: string,
  path: ReadonlyArray<string | number>,
  from: string,
  to: string,
): string {
  const found = propertyAt(text, path, from);
  const name = found?.siblings[found.index]?.children?.[0];
  return name === undefined
    ? text
    : text.slice(0, name.offset) + JSON.stringify(to) + text.slice(name.offset + name.length);
}
