/**
 * Is a file exposed to version control? (R14)
 *
 * Written for `dw.json`, which necessarily holds the Business Manager password in plaintext,
 * so the realistic way a credential becomes public is a committed connection file. The same
 * question applies to the `sandboxes.json` this extension creates, for the opposite reason:
 * it holds no secret, but a team that has not adopted the tool does not want an untracked
 * file sitting in their changes for ever.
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

/**
 * Where git keeps per-clone ignore rules.
 *
 * Never committed and never shared, which is what makes it the right place to keep a file out
 * of one person's changes without touching anything their team pulls.
 */
export function localExcludePath(repositoryRoot: string): string {
  return path.join(repositoryRoot, '.git', 'info', 'exclude');
}

/**
 * Add a rule to this clone's private exclude file.
 *
 * Creates the file and its directory when they are missing, which is normal in a fresh clone,
 * and leaves whatever is already there alone.
 */
export function addLocalExclude(repositoryRoot: string, rule: string): void {
  const file = localExcludePath(repositoryRoot);
  fs.mkdirSync(path.dirname(file), { recursive: true });

  let existing = '';
  try {
    existing = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }

  if (existing.split(/\r?\n/).some((line) => line.trim() === rule)) {
    return;
  }

  const separator = existing === '' || existing.endsWith('\n') ? '' : '\n';
  fs.writeFileSync(file, `${existing}${separator}${rule}\n`, 'utf8');
}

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
export function checkGitExposure(filePath: string): DwJsonExposure {
  const absolute = path.resolve(filePath);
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

  // `.git/info/exclude` first, because a `.gitignore` rule outranks it — gitignore(5) lists
  // the working-tree files above it in precedence. Reading it matters for the file this
  // extension creates: a team that has not adopted the tool wants the list out of their
  // changes without editing a file everybody pulls, and this is where git puts that.
  const localExclude = localExcludePath(repositoryRoot);
  const fromRoot = path.relative(repositoryRoot, absolute).split(path.sep).join('/');
  const excluded = evaluateIgnoreFile(localExclude, fromRoot);
  if (excluded !== undefined) {
    decision = { ...excluded, ignoreFile: localExclude };
  }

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
