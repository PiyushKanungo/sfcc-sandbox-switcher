/**
 * The one JSON edit `jsonc-parser` does not do safely: adding a key.
 *
 * `modify()` is precise when it *replaces* a value, but when it inserts one its formatting
 * range covers the property before it. So adding `code-version` to a `dw.json` whose last key
 * is `"cartridge": ["app_storefront", "int_vendor"]` exploded that array across three lines,
 * and adding a top-level `sites` to a `sandboxes.json` would reflow the entire sandbox array
 * above it. `keepLines: true` does not prevent either.
 *
 * Splicing the text ourselves keeps the blast radius to the characters we add, which is the
 * whole promise this package makes about other people's files.
 */

import { parseTree, type Node } from 'jsonc-parser';

/** Indentation of the line `offset` sits on. */
function indentOfLine(text: string, offset: number): string {
  const lineStart = text.lastIndexOf('\n', offset) + 1;
  return /^[ \t]*/.exec(text.slice(lineStart, offset))?.[0] ?? '';
}

/**
 * Add a top-level property to a JSON object, leaving every existing byte alone.
 *
 * The new property copies the indentation of the line the last property starts on rather than
 * the file's detected indent, so it matches its actual surroundings even in a file that is
 * internally inconsistent. A file written on one line stays on one line.
 *
 * @throws {Error} if the text's root is not an object.
 */
export function insertTopLevelProperty(
  text: string,
  key: string,
  value: unknown,
  eol: '\n' | '\r\n',
  indent: { insertSpaces: boolean; tabSize: number },
): string {
  const root = parseTree(text);
  if (root?.type !== 'object') {
    throw new Error('Expected a JSON object.');
  }

  const unit = indent.insertSpaces ? ' '.repeat(indent.tabSize) : '\t';
  const children: Node[] = root.children ?? [];

  /** The value, re-indented so nested lines sit under their key rather than at column 0. */
  const render = (at: string): string =>
    JSON.stringify(value, undefined, indent.insertSpaces ? indent.tabSize : '\t')
      .split('\n')
      .join(eol + at);

  if (children.length === 0) {
    const open = text.indexOf('{', root.offset);
    const close = text.indexOf('}', open);
    const outer = indentOfLine(text, root.offset);
    const at = `${outer}${unit}`;

    return text.slice(open, close).includes('\n')
      ? `${text.slice(0, open + 1)}${eol}${at}${JSON.stringify(key)}: ${render(
          at,
        )}${eol}${outer}${text.slice(close)}`
      : `${text.slice(0, open + 1)}${JSON.stringify(key)}: ${JSON.stringify(value)}${text.slice(
          close,
        )}`;
  }

  const last = children[children.length - 1] as Node;
  const end = last.offset + last.length;

  if (!text.slice(root.offset, end).includes('\n')) {
    return `${text.slice(0, end)}, ${JSON.stringify(key)}: ${JSON.stringify(value)}${text.slice(
      end,
    )}`;
  }

  const at = indentOfLine(text, last.offset);
  return `${text.slice(0, end)},${eol}${at}${JSON.stringify(key)}: ${render(at)}${text.slice(end)}`;
}
