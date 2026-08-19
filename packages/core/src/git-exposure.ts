/**
 * Is `dw.json` exposed to version control? (R14)
 *
 * `dw.json` necessarily holds the Business Manager password in plaintext, so the realistic
 * way a credential becomes public is a committed connection file. This is the one exposure
 * the tool cannot prevent on the user's behalf, which makes warning about it worthwhile.
 *
 * Evaluated by reading `.gitignore` rather than by running `git`. The extension must take no
 * privileged action on a managed laptop (PRD §7.1), and spawning a process is exactly what
 * EDR and AppLocker block. The trade is accuracy: this understands the common `.gitignore`
 * forms, not the entire specification, so it reports what it is confident about and stays
 * quiet otherwise.
 */

import * as fs from 'fs';
import * as path from 'path';

export type DwJsonExposure =
  /** Not inside a git working tree; nothing to warn about. */
  | { kind: 'no-repository' }
  /** A `.gitignore` rule covers the file. */
  | { kind: 'ignored'; rule: string; ignoreFile: string }
  /** Inside a repository with no rule covering the file — the password can be committed. */
  | { kind: 'exposed'; repositoryRoot: string };

/** Find the working-tree root by walking up for `.git` (a directory, or a file in worktrees). */
function findRepositoryRoot(startDir: string): string | undefined {
  let current = path.resolve(startDir);

  for (;;) {
    if (fs.existsSync(path.join(current, '.git'))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

/**
 * Translate one `.gitignore` pattern into a regular expression matched against a path
 * relative to the directory containing that `.gitignore`, using forward slashes.
 *
 * Supports the forms that actually appear in practice: literal names, `*` and `?` wildcards,
 * a leading `/` anchor, and `**` spanning directories. Character classes and other rarities
 * are not attempted — an unsupported pattern simply never matches, which keeps this from
 * claiming a file is ignored when it may not be.
 */
function patternToRegExp(pattern: string): RegExp | undefined {
  if (pattern.includes('[')) {
    return undefined;
  }

  const anchored = pattern.startsWith('/');
  const body = anchored ? pattern.slice(1) : pattern;

  let expression = '';
  for (let index = 0; index < body.length; index += 1) {
    const character = body[index] as string;

    if (character === '*') {
      if (body[index + 1] === '*') {
        // `**` spans directory separators.
        expression += '.*';
        index += 1;
        if (body[index + 1] === '/') {
          index += 1;
        }
      } else {
        expression += '[^/]*';
      }
    } else if (character === '?') {
      expression += '[^/]';
    } else {
      expression += character.replace(/[.+^${}()|\\]/g, '\\$&');
    }
  }

  // An unanchored pattern with no slash matches the file's basename at any depth, which is
  // how `dw.json` in a root .gitignore covers a nested cartridge's file.
  const prefix = anchored || body.includes('/') ? '^' : '^(?:.*/)?';
  return new RegExp(`${prefix}${expression}$`);
}

/** Evaluate one `.gitignore` against a relative path. Later rules win, per git semantics. */
function evaluateIgnoreFile(
  ignoreFilePath: string,
  relativePath: string,
): { ignored: boolean; rule: string } | undefined {
  let contents: string;
  try {
    contents = fs.readFileSync(ignoreFilePath, 'utf8');
  } catch {
    return undefined;
  }

  let decision: { ignored: boolean; rule: string } | undefined;

  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) {
      continue;
    }
    // A trailing slash restricts the rule to directories, so it cannot cover dw.json.
    if (line.endsWith('/')) {
      continue;
    }

    const negated = line.startsWith('!');
    const pattern = negated ? line.slice(1) : line;
    const expression = patternToRegExp(pattern);

    if (expression?.test(relativePath) === true) {
      decision = { ignored: !negated, rule: line };
    }
  }

  return decision;
}

/**
 * Decide whether a `dw.json` is protected from being committed.
 *
 * `.gitignore` files are evaluated from the repository root downwards, so a rule nearer the
 * file wins — matching git's own precedence.
 */
export function checkDwJsonExposure(dwJsonPath: string): DwJsonExposure {
  const absolute = path.resolve(dwJsonPath);
  const repositoryRoot = findRepositoryRoot(path.dirname(absolute));

  if (repositoryRoot === undefined) {
    return { kind: 'no-repository' };
  }

  // Every directory from the repository root down to the file may hold a .gitignore.
  const directories: string[] = [];
  let current = path.dirname(absolute);
  for (;;) {
    directories.unshift(current);
    if (current === repositoryRoot || path.dirname(current) === current) {
      break;
    }
    current = path.dirname(current);
  }

  let decision: { ignored: boolean; rule: string; ignoreFile: string } | undefined;

  for (const directory of directories) {
    const ignoreFile = path.join(directory, '.gitignore');
    const relativePath = path.relative(directory, absolute).split(path.sep).join('/');
    const result = evaluateIgnoreFile(ignoreFile, relativePath);
    if (result !== undefined) {
      decision = { ...result, ignoreFile };
    }
  }

  if (decision?.ignored === true) {
    return { kind: 'ignored', rule: decision.rule, ignoreFile: decision.ignoreFile };
  }

  return { kind: 'exposed', repositoryRoot };
}
