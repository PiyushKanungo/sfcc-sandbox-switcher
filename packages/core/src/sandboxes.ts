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
import { type DwJson, parseDwJson } from './dwjson';
import { type DwJsonTargets, readTargets } from './dwjson-targets';
import { normalizeHostname, normalizeStorefrontAlias, storefrontUrl } from './hostname';

/**
 * A storefront: one site the project defines.
 *
 * `site` is its Business Manager site id. `label` is what the developer calls it —
 * "US storefront" says more at a glance than `RefArchGlobal`.
 *
 * Deliberately *not* where an address goes. A site is a project fact and the same everywhere
 * it is deployed; the address it answers on is an instance fact, and lives on the sandbox as
 * an alias. Earlier versions let a storefront be a bare URL, which is still read for the
 * lists already written that way, but the question a user is asked is only ever about a site.
 *
 * A list file may write either form: a bare string when the site id speaks for itself, or an
 * object when it has a name. Both parse to this.
 */
export interface Storefront {
  site: string;
  label?: string;
}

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
   * Separate address for file access, for the few instances that have one.
   *
   * Remembered here because a switch has to take the previous sandbox's out of `dw.json`, and
   * would otherwise have nowhere to get it back from.
   */
  webdavHostname?: string;
  /**
   * Where this instance answers for a site, when it is not the standard address.
   *
   * Keyed by site id, so an alias is always entered against a site the project already has.
   * The site list is global and works on every sandbox unchanged; this is the one thing that
   * cannot be — `https://dev-shop.example.com` is one box, and the same site on staging is a
   * different address. Absent for most sandboxes, which answer on the standard
   * `Sites-<id>-Site` path built from their hostname.
   */
  aliases?: Record<string, string>;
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
  /**
   * Storefronts shared by every sandbox in the list, from the file's top-level `sites`.
   *
   * Declared once because in practice a project's sites are the same wherever it is deployed
   * — `RefArch` is `RefArch` on dev, QA and staging. Asking for them per instance made the
   * developer answer the same question once per sandbox and get it wrong on the one they
   * forgot.
   */
  sites: Storefront[];
  /**
   * The file `sites` was read from, when any were found.
   *
   * Writers need this. Shared storefronts resolve project-over-personal, but a writer that
   * picked its file from a *sandbox row* would write the team's list into a personal file, or
   * a personal list into the committed one — and in the first case the write then disappears,
   * because the project list still wins on the next read.
   */
  sitesFile?: string;
  problems: SandboxListProblem[];
}

/**
 * The address to open a storefront at on one instance.
 *
 * The instance's alias for that site when it has one, and the standard path built from its
 * hostname otherwise. That is the whole of the feature: sites are declared once for the
 * project and work everywhere, and a sandbox that answers somewhere else says so per site.
 */
export function storefrontAddress(sandbox: Sandbox, storefront: Storefront): string {
  return sandbox.aliases?.[storefront.site] ?? storefrontUrl(sandbox.hostname, storefront.site);
}

/** What to show for a storefront in a list: its name if it has one, otherwise what it is. */
export function storefrontLabel(storefront: Storefront): string {
  return storefront.label ?? storefront.site;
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
      sites: [],
      problems: [{ file, message: (error as Error).message }],
    };
  }

  const entries = (root as { sandboxes?: unknown }).sandboxes;
  if (entries === undefined) {
    return {
      sandboxes: [],
      sites: [],
      problems: [{ file, message: `${file} has no "sandboxes" array.` }],
    };
  }
  if (!Array.isArray(entries)) {
    return {
      sandboxes: [],
      sites: [],
      problems: [{ file, message: `${file}: "sandboxes" must be an array.` }],
    };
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

    const webdavHostname = entry['webdavHostname'];
    if (webdavHostname !== undefined) {
      try {
        sandbox.webdavHostname = normalizeHostname(
          typeof webdavHostname === 'string' ? webdavHostname : '',
        );
      } catch {
        reject(`Sandbox ${JSON.stringify(id)}: "webdavHostname" must be an address; ignoring it.`);
      }
    }

    const aliases = parseAliases(entry['aliases'], `Sandbox ${JSON.stringify(id)}`, reject);
    if (aliases !== undefined) {
      sandbox.aliases = aliases;
    }

    sandboxes.push(sandbox);
  });

  const shared =
    parseSites((root as { sites?: unknown }).sites, file, (message) =>
      problems.push({ file, message }),
    ) ?? [];

  return {
    sandboxes,
    sites: shared,
    ...(shared.length === 0 ? {} : { sitesFile: file }),
    problems,
  };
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
  where: string,
  reject: (message: string) => void,
): Storefront[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    reject(`${where}: "sites" must be an array; ignoring it.`);
    return undefined;
  }

  const sites: Storefront[] = [];
  value.forEach((raw, position) => {
    const storefront = parseStorefront(raw);
    if (storefront === undefined) {
      // The message never quotes the value: a hand-edited list can hold anything (R13).
      reject(`${where}: storefront ${position} must be a site id, a URL, or {"site": …}.`);
      return;
    }
    sites.push(storefront);
  });

  return sites.length === 0 ? undefined : sites;
}

/**
 * Validate the optional `aliases` map: site id to address.
 *
 * A bad pair is dropped with a problem reported rather than costing the whole sandbox, for
 * the same reason a bad storefront does: a typo in one address should not stop you switching
 * to the instance.
 */
function parseAliases(
  value: unknown,
  where: string,
  reject: (message: string) => void,
): Record<string, string> | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    reject(`${where}: "aliases" must be an object of site id to address; ignoring it.`);
    return undefined;
  }

  const aliases: Record<string, string> = {};
  for (const [site, address] of Object.entries(value as Record<string, unknown>)) {
    if (typeof address !== 'string') {
      // The message names the site id, which is structure, never the address (R13).
      reject(`${where}: the alias for ${JSON.stringify(site)} must be an address; ignoring it.`);
      continue;
    }
    try {
      // A hand-written list may hold the bare host Business Manager shows, like the prompt
      // accepts. Both end up stored the same way.
      aliases[site] = normalizeStorefrontAlias(address);
    } catch {
      reject(`${where}: the alias for ${JSON.stringify(site)} must be an address; ignoring it.`);
    }
  }

  return Object.keys(aliases).length === 0 ? undefined : aliases;
}

/** Accept either spelling of a storefront: `"RefArch"` or `{ "site": "RefArch", "label": … }`. */
function parseStorefront(raw: unknown): Storefront | undefined {
  if (typeof raw === 'string') {
    return raw.trim() === '' ? undefined : { site: raw.trim() };
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }

  const site = (raw as { site?: unknown }).site;
  if (typeof site !== 'string' || site.trim() === '') {
    return undefined;
  }

  const label = (raw as { label?: unknown }).label;
  return typeof label === 'string' && label.trim() !== ''
    ? { site: site.trim(), label: label.trim() }
    : { site: site.trim() };
}

/**
 * Write storefronts back in the least noisy shape that carries them.
 *
 * A site id with no name stays a bare string, because that is what a hand-written list looks
 * like and turning every entry into an object to accommodate the occasional label would make
 * a shared file worse for everyone who does not use them.
 */
export function serializeStorefronts(
  sites: readonly Storefront[],
): Array<string | { site: string; label: string }> {
  return sites.map((storefront) =>
    storefront.label === undefined
      ? storefront.site
      : { site: storefront.site, label: storefront.label },
  );
}

/** Read one list file. A missing file is normal and yields an empty list, not a problem. */
export function loadSandboxListFile(file: string, source: 'user' | 'project'): SandboxList {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { sandboxes: [], sites: [], problems: [] };
    }
    return { sandboxes: [], sites: [], problems: [{ file, message: (error as Error).message }] };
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
      ? { sandboxes: [], sites: [], problems: [] }
      : loadSandboxListFile(projectSandboxListPath(options.projectDir), 'project');

  const overridden = new Set(project.sandboxes.map((sandbox) => sandbox.id));
  const merged = [
    ...project.sandboxes,
    ...user.sandboxes.filter((sandbox) => !overridden.has(sandbox.id)),
  ];

  // Shared storefronts follow the same precedence as entries: the committed list is the
  // team's answer, and a personal one fills in only when the project has not spoken. The file
  // travels with them so a writer cannot put them somewhere they will not be read from.
  const fromProject = project.sites.length > 0;
  const sites = fromProject ? project.sites : user.sites;
  const sitesFile = fromProject ? project.sitesFile : user.sitesFile;

  return {
    sandboxes: merged,
    sites,
    ...(sitesFile === undefined ? {} : { sitesFile }),
    problems: [...project.problems, ...user.problems],
  };
}

/**
 * Match the current `dw.json` target against the configured list.
 *
 * An unknown hostname is not an error — a developer may have hand-edited the file, and the
 * status bar must still tell the truth about where uploads are going (A8).
 */
export function resolveActive(
  dwJson: DwJson | undefined,
  sandboxes: readonly Sandbox[],
): DwJsonTargets & { sandbox?: Sandbox } {
  const targets = readTargets(dwJson);
  const match = sandboxes.find((sandbox) => sandbox.hostname === targets.hostname);
  return match === undefined ? targets : { ...targets, sandbox: match };
}

/** Display name for a sandbox: its label if it has one, otherwise its id. */
export function sandboxLabel(sandbox: Sandbox): string {
  return sandbox.label ?? sandbox.id;
}
