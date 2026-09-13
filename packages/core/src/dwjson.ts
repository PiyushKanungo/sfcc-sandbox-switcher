/**
 * Locate, read, patch and write `dw.json` (R8, A1–A4).
 *
 * The whole product rests on one rule: **clone and patch, never reconstruct.** Real
 * `dw.json` files carry `cartridge`, `client-id`, `p12`, vendor keys such as `sitecode`,
 * and anything else a team has added. Rebuilding the object from the fields we know about
 * destroys the rest, which is the single most damaging bug this tool could ship.
 *
 * So edits go through `jsonc-parser`'s `modify()`/`applyEdits()`, which return the minimal
 * text edits needed to change one value. Everything outside the edited span — key order,
 * indentation, line endings, comments, the trailing newline — is preserved byte-for-byte
 * because it is never rewritten.
 */

import * as fs from 'fs';
import * as path from 'path';
import {
  applyEdits,
  findNodeAtLocation,
  modify,
  parse,
  parseTree,
  printParseErrorCode,
  type FormattingOptions,
  type Node,
  type ParseError,
} from 'jsonc-parser';

/** The connection fields this tool is allowed to change. Nothing else is ever touched. */
export interface DwJsonPatch {
  hostname?: string;
  /** Written to the `code-version` key. */
  codeVersion?: string;
  username?: string;
  password?: string;
}

/** A parsed `dw.json`. Unknown keys are preserved and surfaced under the index signature. */
export interface DwJson {
  hostname?: string;
  username?: string;
  password?: string;
  'code-version'?: string;
  [key: string]: unknown;
}

export interface DwJsonFile {
  /** Absolute path to the file. */
  path: string;
  /** File text with any BOM removed. */
  text: string;
  parsed: DwJson;
  /** Line ending detected in the file. */
  eol: '\n' | '\r\n';
  indent: { insertSpaces: boolean; tabSize: number };
  /** True when the file on disk started with a UTF-8 BOM. Writing always removes it (A4). */
  hadBom: boolean;
}

/** Result of looking for a connection file in a workspace folder. */
export type LocateResult =
  | { kind: 'json'; path: string }
  /** `dw.js` is a JS module. Prophet reads it; we refuse to rewrite it rather than corrupt it. */
  | { kind: 'js-unwritable'; path: string }
  | { kind: 'none' };

const BOM = '\uFEFF';

/** Directories never worth walking when looking for a connection file. */
const SKIP_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  '.svn',
  '.hg',
  'dist',
  'build',
  'out',
  '.vscode',
  '.idea',
  'coverage',
]);

/**
 * Find the connection file a workspace folder is governed by.
 *
 * Matches Prophet's rule exactly (see PRD §7): glob `**\/dw.{js,json}`, sort by path depth,
 * take the shallowest. Agreeing on this is what keeps the status bar honest — if we edited
 * a different file than Prophet reads, the indicator would lie.
 *
 * Ties at equal depth are broken alphabetically for determinism, and `dw.json` is preferred
 * over `dw.js` at the same depth since it is the file we can actually manage.
 */
export function locateDwJson(root: string, maxDepth = 6): LocateResult {
  const found: Array<{ file: string; depth: number }> = [];

  const walk = (directory: string, depth: number): void => {
    if (depth > maxDepth) {
      return;
    }

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      // Unreadable directory (permissions, race with a delete) is not an error here.
      return;
    }

    for (const entry of entries) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRECTORIES.has(entry.name)) {
          walk(full, depth + 1);
        }
      } else if (entry.isFile() && (entry.name === 'dw.json' || entry.name === 'dw.js')) {
        found.push({ file: full, depth });
      }
    }
  };

  walk(root, 0);

  if (found.length === 0) {
    return { kind: 'none' };
  }

  found.sort((a, b) => {
    if (a.depth !== b.depth) {
      return a.depth - b.depth;
    }
    const aIsJson = path.basename(a.file) === 'dw.json';
    const bIsJson = path.basename(b.file) === 'dw.json';
    if (aIsJson !== bIsJson) {
      return aIsJson ? -1 : 1;
    }
    return a.file.localeCompare(b.file);
  });

  const shallowest = found[0] as { file: string; depth: number };
  return path.basename(shallowest.file) === 'dw.json'
    ? { kind: 'json', path: shallowest.file }
    : { kind: 'js-unwritable', path: shallowest.file };
}

/** Detect the dominant line ending. A single CRLF is enough — mixed files are rare and CRLF wins. */
function detectEol(text: string): '\n' | '\r\n' {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

/**
 * Detect indentation from the first indented line.
 *
 * Falls back to two spaces, which is what every `dw.json` example in the ecosystem uses.
 */
function detectIndent(text: string): { insertSpaces: boolean; tabSize: number } {
  for (const line of text.split(/\r?\n/)) {
    const match = /^([ \t]+)\S/.exec(line);
    if (!match) {
      continue;
    }
    const whitespace = match[1] as string;
    if (whitespace.startsWith('\t')) {
      return { insertSpaces: false, tabSize: 4 };
    }
    return { insertSpaces: true, tabSize: whitespace.length };
  }
  return { insertSpaces: true, tabSize: 2 };
}

/** Strip a UTF-8 BOM if present. Downstream tools `JSON.parse` raw bytes and choke on it (PRD §7). */
function stripBom(text: string): { text: string; hadBom: boolean } {
  return text.startsWith(BOM)
    ? { text: text.slice(BOM.length), hadBom: true }
    : { text, hadBom: false };
}

/** Parse `dw.json` text, throwing a message that points at the actual problem. */
export function parseDwJson(text: string, filePath = 'dw.json'): DwJson {
  const errors: ParseError[] = [];
  const parsed = parse(text, errors, { allowTrailingComma: true }) as unknown;

  if (errors.length > 0) {
    const first = errors[0] as ParseError;
    const line = text.slice(0, first.offset).split(/\r?\n/).length;
    throw new Error(
      `${filePath} is not valid JSON: ${printParseErrorCode(first.error)} at line ${line}.`,
    );
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${filePath} must contain a JSON object.`);
  }

  const duplicate = duplicateKeyIn(text);
  if (duplicate !== undefined) {
    throw new Error(
      `${filePath} has more than one ${JSON.stringify(duplicate)} entry. ` +
        'Delete the duplicates and try again.',
    );
  }

  return parsed as DwJson;
}

/**
 * Find a top-level key that appears more than once.
 *
 * JSON allows this and readers disagree about what it means. `parse()` keeps the *last*
 * occurrence, matching `JSON.parse` and therefore Prophet; `modify()` edits the *first*. So a
 * file with two `hostname` keys let the status bar report one instance while uploads went to
 * another — a silent wrong-sandbox deploy, which is the single failure this product exists to
 * prevent, arriving through the one door nothing was watching.
 *
 * Refusing the file is the right answer rather than picking a side: the ambiguity is in the
 * file, and no behaviour we choose is what every reader will do with it.
 *
 * Only the key name is reported, never a value — a key is structure, a value may be a
 * password (R13).
 */
function duplicateKeyIn(text: string): string | undefined {
  const root = parseTree(text);
  if (root?.type !== 'object') {
    return undefined;
  }

  const seen = new Set<string>();
  for (const property of root.children ?? []) {
    const key = property.children?.[0]?.value as unknown;
    if (typeof key !== 'string') {
      continue;
    }
    if (seen.has(key)) {
      return key;
    }
    seen.add(key);
  }

  return undefined;
}

/** Read and parse a `dw.json`, capturing the formatting details needed to write it back unchanged. */
export function readDwJson(filePath: string): DwJsonFile {
  const raw = fs.readFileSync(filePath, 'utf8');
  const { text, hadBom } = stripBom(raw);

  return {
    path: filePath,
    text,
    parsed: parseDwJson(text, filePath),
    eol: detectEol(text),
    indent: detectIndent(text),
    hadBom,
  };
}

/** Map our patch fields onto the keys actually used in `dw.json`. */
const PATCH_KEYS: ReadonlyArray<[keyof DwJsonPatch, string]> = [
  ['hostname', 'hostname'],
  ['codeVersion', 'code-version'],
  ['username', 'username'],
  ['password', 'password'],
];

/**
 * Add a top-level property without letting the formatter touch its neighbours.
 *
 * `modify()` is precise when it *replaces* a value, but when it inserts one its formatting
 * range covers the property before it — so adding `code-version` to a file whose last key is
 * `"cartridge": ["app_storefront", "int_vendor"]` exploded that array across three lines.
 * `keepLines` does not prevent it. That is the common Prophet layout, and switching to a
 * sandbox that declares a code version is the ordinary operation, so the headline promise —
 * only connection fields change, every other byte survives — was breaking on a routine switch.
 *
 * Splicing the text ourselves keeps the blast radius to the characters we add. The new
 * property copies the indentation of the line the last one starts on rather than the file's
 * detected indent, so it matches its actual surroundings even in a file that is inconsistent.
 */
function insertConnectionKey(
  text: string,
  key: string,
  value: string,
  eol: '\n' | '\r\n',
  indent: { insertSpaces: boolean; tabSize: number },
): string {
  const root = parseTree(text);
  if (root?.type !== 'object') {
    // Also the guard the exported entry point lacked: without it a non-object root reached
    // jsonc-parser and came back as "Can not add index to parent of type array".
    throw new Error('dw.json must contain a JSON object.');
  }

  const property = `${JSON.stringify(key)}: ${JSON.stringify(value)}`;
  const children: Node[] = root.children ?? [];

  if (children.length === 0) {
    const open = text.indexOf('{', root.offset);
    const close = text.indexOf('}', open);
    const indentText = indent.insertSpaces ? ' '.repeat(indent.tabSize) : '\t';
    const onOneLine = !text.slice(open, close).includes('\n');

    return onOneLine
      ? `${text.slice(0, open + 1)}${property}${text.slice(close)}`
      : `${text.slice(0, open + 1)}${eol}${indentText}${property}${eol}${text.slice(close)}`;
  }

  const last = children[children.length - 1] as Node;
  const end = last.offset + last.length;

  // A file written on one line stays on one line; anything else gets its own.
  if (!text.slice(root.offset, end).includes('\n')) {
    return `${text.slice(0, end)}, ${property}${text.slice(end)}`;
  }

  const lineStart = text.lastIndexOf('\n', last.offset) + 1;
  const indentText = /^[ \t]*/.exec(text.slice(lineStart, last.offset))?.[0] ?? '';

  return `${text.slice(0, end)},${eol}${indentText}${property}${text.slice(end)}`;
}

/**
 * Apply a connection patch to `dw.json` text (R8).
 *
 * Only the values of the supplied fields change. Undefined fields are left alone entirely —
 * this is a patch, not a replacement, so omitting `password` keeps whatever is already there.
 */
export function patchDwJson(
  text: string,
  patch: DwJsonPatch,
  options?: { eol?: '\n' | '\r\n'; indent?: { insertSpaces: boolean; tabSize: number } },
): string {
  const eol = options?.eol ?? detectEol(text);
  const indent = options?.indent ?? detectIndent(text);

  const formattingOptions: FormattingOptions = {
    tabSize: indent.tabSize,
    insertSpaces: indent.insertSpaces,
    eol,
    // Only reformat what we edit; never reflow the rest of the document.
    keepLines: true,
  };

  let result = text;
  for (const [field, key] of PATCH_KEYS) {
    const value = patch[field];
    if (value === undefined) {
      continue;
    }

    // Replacing is what `modify()` does well; inserting is what it reformats around.
    const root = parseTree(result);
    const present = root !== undefined && findNodeAtLocation(root, [key]) !== undefined;
    if (present) {
      result = applyEdits(result, modify(result, [key], value, { formattingOptions }));
    } else {
      result = insertConnectionKey(result, key, value, eol, indent);
    }
  }

  return result;
}

/**
 * Write `dw.json` as UTF-8 with no BOM (A4).
 *
 * Node's `'utf8'` encoding never prepends a BOM, which is exactly what this ecosystem needs;
 * the equivalent PowerShell call does, and that is the trap documented in PRD §7.
 *
 * Deliberately an in-place write rather than the usual write-temp-then-rename: `dw.json`
 * holds a password, and a rename would replace the file with a fresh one carrying default
 * permissions, silently widening access on a machine where the developer had tightened it.
 * Writing in place preserves the existing mode and ownership. The crash window this trades
 * away is a single small write, and the file is recoverable from the sandbox list.
 */
export function writeDwJson(filePath: string, text: string): void {
  const { text: withoutBom } = stripBom(text);
  fs.writeFileSync(filePath, withoutBom, 'utf8');
}

/** Read, patch and write in one step. Returns the text written. */
export function applyDwJsonPatch(filePath: string, patch: DwJsonPatch): string {
  const file = readDwJson(filePath);
  const patched = patchDwJson(file.text, patch, { eol: file.eol, indent: file.indent });
  writeDwJson(filePath, patched);
  return patched;
}
