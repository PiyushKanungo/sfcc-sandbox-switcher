/**
 * Sandbox list loading, validation and two-level merge (R5, R9, R12).
 *
 * Two files, both optional, neither containing a secret:
 *   - a **user** list at `~/.dw-json-manager/sandboxes.json` for personal sandboxes
 *   - a **project** list next to `dw.json`, committed so a team shares one set
 *
 * Project entries win on id collision, so a team default can be overridden locally without
 * editing the shared file. Both ship empty; nothing is ever seeded (PRD §8).
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseDwJson } from './dwjson';
import { normalizeHostname } from './hostname';

export interface Sandbox {
  /** Stable identifier, unique within a list. */
  id: string;
  /** Display name for the quick pick. Falls back to the id. */
  label?: string;
  /** Canonical hostname (already normalised on load). */
  hostname: string;
  /** Code version to write on switch. */
  codeVersion?: string;
  /** Business Manager username; keys the keychain entry together with the hostname. */
  username?: string;
  /**
   * Storefronts on this instance, as site ids or full URLs.
   *
   * An instance hosts however many sites a project defines, and their ids cannot be discovered
   * without an authenticated API call, so they are declared rather than found. A full URL
   * covers a site reached through a configured alias.
   */
  sites?: string[];
  /** Require confirmation before switching here (R12). */
  protected: boolean;
  /** Which list this entry came from. Used to explain overrides in the UI. */
  source: 'user' | 'project';
}

/** A problem with one entry, reported rather than thrown so one bad entry cannot hide the rest. */
export interface SandboxListProblem {
  file: string;
  /** Index in the file's `sandboxes` array, when the problem is entry-scoped. */
  index?: number;
  message: string;
}

export interface SandboxList {
  sandboxes: Sandbox[];
  problems: SandboxListProblem[];
}

/**
 * Environment override for the configuration directory.
 *
 * Managed laptops often redirect `%USERPROFILE%` to a network share, which can be slow,
 * intermittently unavailable offline, or read-only. This is the escape hatch for that.
 */
export const CONFIG_DIR_ENV_VAR = 'DW_JSON_MANAGER_HOME';

/**
 * Directory holding user-level configuration and the fallback credential file.
 *
 * Precedence: an explicit `homeDir` (callers and tests) wins, then `DW_JSON_MANAGER_HOME`,
 * then the real home directory.
 */
export function userConfigDir(homeDir?: string): string {
  if (homeDir === undefined) {
    const override = process.env[CONFIG_DIR_ENV_VAR];
    if (override !== undefined && override.trim() !== '') {
      return override;
    }
  }
  return path.join(homeDir ?? os.homedir(), '.dw-json-manager');
}

/** Path of the user-level sandbox list. */
export function userSandboxListPath(homeDir?: string): string {
  return path.join(userConfigDir(homeDir), 'sandboxes.json');
}

/** Path of the project-level sandbox list, which sits beside `dw.json`. */
export function projectSandboxListPath(projectDir: string): string {
  return path.join(projectDir, 'sandboxes.json');
}

const ID_PATTERN = /^[A-Za-z0-9._-]+$/;

/**
 * Validate and normalise the contents of one sandbox list file.
 *
 * Hand-written rather than schema-driven: the shape is small, and this keeps `core`'s
 * dependency list at exactly one entry while producing better messages than a generic
 * validator would.
 */
function parseSandboxList(
  text: string,
  file: string,
  source: 'user' | 'project',
): SandboxList {
  const problems: SandboxListProblem[] = [];
  const sandboxes: Sandbox[] = [];

  let root: unknown;
  try {
    root = parseDwJson(text, file);
  } catch (error) {
    return {
      sandboxes: [],
      problems: [{ file, message: (error as Error).message }],
    };
  }

  const entries = (root as { sandboxes?: unknown }).sandboxes;
  if (entries === undefined) {
    return { sandboxes: [], problems: [{ file, message: `${file} has no "sandboxes" array.` }] };
  }
  if (!Array.isArray(entries)) {
    return { sandboxes: [], problems: [{ file, message: `${file}: "sandboxes" must be an array.` }] };
  }

  const seen = new Set<string>();

  entries.forEach((raw, index) => {
    const reject = (message: string): void => {
      problems.push({ file, index, message });
    };

    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      reject('Entry must be an object.');
      return;
    }
    const entry = raw as Record<string, unknown>;

    const id = entry['id'];
    if (typeof id !== 'string' || id === '') {
      reject('Entry is missing a string "id".');
      return;
    }
    if (!ID_PATTERN.test(id)) {
      // The rejected value is not echoed: it failed the pattern, so it could be anything,
      // including a secret pasted into the wrong field. The index locates it well enough.
      reject('Id may only contain letters, digits, dot, dash and underscore.');
      return;
    }
    if (seen.has(id)) {
      reject(`Duplicate id ${JSON.stringify(id)} in the same file; the first entry is kept.`);
      return;
    }

    const rawHostname = entry['hostname'];
    if (typeof rawHostname !== 'string' || rawHostname.trim() === '') {
      reject(`Sandbox ${JSON.stringify(id)} is missing a string "hostname".`);
      return;
    }

    let hostname: string;
    try {
      hostname = normalizeHostname(rawHostname);
    } catch (error) {
      reject(`Sandbox ${JSON.stringify(id)}: ${(error as Error).message}`);
      return;
    }

    const optionalString = (key: 'label' | 'codeVersion' | 'username'): string | undefined => {
      const value = entry[key];
      if (value === undefined) {
        return undefined;
      }
      if (typeof value !== 'string') {
        reject(`Sandbox ${JSON.stringify(id)}: "${key}" must be a string; ignoring it.`);
        return undefined;
      }
      return value;
    };

    const isProtected = entry['protected'];
    if (isProtected !== undefined && typeof isProtected !== 'boolean') {
      reject(`Sandbox ${JSON.stringify(id)}: "protected" must be a boolean; treating it as false.`);
    }

    seen.add(id);

    const sandbox: Sandbox = {
      id,
      hostname,
      protected: isProtected === true,
      source,
    };

    const label = optionalString('label');
    if (label !== undefined) {
      sandbox.label = label;
    }
    const codeVersion = optionalString('codeVersion');
    if (codeVersion !== undefined) {
      sandbox.codeVersion = codeVersion;
    }
    const username = optionalString('username');
    if (username !== undefined) {
      sandbox.username = username;
    }

    const sites = parseSites(entry['sites'], id, reject);
    if (sites !== undefined) {
      sandbox.sites = sites;
    }

    sandboxes.push(sandbox);
  });

  return { sandboxes, problems };
}

/**
 * Validate the optional `sites` array.
 *
 * Entries are not resolved to URLs here. A site id is meaningless without the hostname it
 * belongs to, and storing the assembled URL would bake in a host that the entry is allowed to
 * change later — so the raw value is kept and the URL built at the moment it is opened.
 *
 * A bad entry is dropped with a problem reported rather than rejecting the whole sandbox: a
 * typo in one storefront should not cost you the ability to switch to the instance.
 */
function parseSites(
  value: unknown,
  id: string,
  reject: (message: string) => void,
): string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    reject(`Sandbox ${JSON.stringify(id)}: "sites" must be an array; ignoring it.`);
    return undefined;
  }

  const sites = value.filter((site, position): site is string => {
    if (typeof site !== 'string' || site.trim() === '') {
      reject(`Sandbox ${JSON.stringify(id)}: site ${position} must be a non-empty string.`);
      return false;
    }
    return true;
  });

  return sites.length === 0 ? undefined : sites;
}

/** Read one list file. A missing file is normal and yields an empty list, not a problem. */
export function loadSandboxListFile(file: string, source: 'user' | 'project'): SandboxList {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { sandboxes: [], problems: [] };
    }
    return { sandboxes: [], problems: [{ file, message: (error as Error).message }] };
  }

  return parseSandboxList(text.replace(/^\uFEFF/, ''), file, source);
}

export interface LoadSandboxesOptions {
  /** Directory holding `dw.json` and the project list. Omit when there is no open project. */
  projectDir?: string;
  /** Explicit home directory. Omit to use `DW_JSON_MANAGER_HOME`, then the real home. */
  homeDir?: string;
  /**
   * Full path to the personal list, when the user keeps it somewhere of their own choosing.
   *
   * Takes precedence over `homeDir`. A list saved somewhere the tool does not look would be
   * written once and never read again, so the chosen location has to be recorded and passed
   * back in here.
   */
  userListPath?: string;
}

/**
 * Load the user list, then merge the project list over it.
 *
 * Ordering is deliberate: project entries appear first, since those are the ones a team
 * works with day to day, followed by personal entries that were not overridden.
 */
export function loadSandboxes(options: LoadSandboxesOptions = {}): SandboxList {
  // homeDir is passed through undefined so the environment override still applies
  // (see userConfigDir); an explicit userListPath wins over both.
  const userFile =
    options.userListPath !== undefined && options.userListPath.trim() !== ''
      ? options.userListPath
      : userSandboxListPath(options.homeDir);
  const user = loadSandboxListFile(userFile, 'user');
  const project =
    options.projectDir === undefined
      ? { sandboxes: [], problems: [] }
      : loadSandboxListFile(projectSandboxListPath(options.projectDir), 'project');

  const overridden = new Set(project.sandboxes.map((sandbox) => sandbox.id));
  const merged = [
    ...project.sandboxes,
    ...user.sandboxes.filter((sandbox) => !overridden.has(sandbox.id)),
  ];

  return { sandboxes: merged, problems: [...project.problems, ...user.problems] };
}

/**
 * Match the current `dw.json` target against the configured list.
 *
 * An unknown hostname is not an error — a developer may have hand-edited the file, and the
 * status bar must still tell the truth about where uploads are going (A8).
 */
export function resolveActive(
  dwJson: { hostname?: string; 'code-version'?: string } | undefined,
  sandboxes: readonly Sandbox[],
): { hostname?: string; codeVersion?: string; sandbox?: Sandbox } {
  const rawHostname = dwJson?.hostname;
  if (typeof rawHostname !== 'string' || rawHostname.trim() === '') {
    return {};
  }

  let hostname: string;
  try {
    hostname = normalizeHostname(rawHostname);
  } catch {
    hostname = rawHostname.trim().toLowerCase();
  }

  const codeVersion = dwJson?.['code-version'];
  const match = sandboxes.find((sandbox) => sandbox.hostname === hostname);

  const active: { hostname?: string; codeVersion?: string; sandbox?: Sandbox } = { hostname };
  if (typeof codeVersion === 'string') {
    active.codeVersion = codeVersion;
  }
  if (match !== undefined) {
    active.sandbox = match;
  }
  return active;
}

/** Display name for a sandbox: its label if it has one, otherwise its id. */
export function sandboxLabel(sandbox: Sandbox): string {
  return sandbox.label ?? sandbox.id;
}
