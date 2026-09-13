/**
 * A5 and PRD §8 — the repository must stay safe to open-source.
 *
 * The commit history is part of the published artifact, so a real hostname committed once is
 * public forever. This test scans the working tree for anything that looks like a real
 * instance or a leaked secret, and fails the build before the commit rather than after.
 *
 * Placeholder realms (`abcd-001`, `efgh-002`) and `example.com` are the only permitted forms.
 */

import * as fs from 'fs';
import * as path from 'path';

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

const SKIP_DIRECTORIES = new Set(['node_modules', '.git', 'dist', 'coverage', '.vscode']);

/**
 * Realms allowed to appear in source, docs and fixtures.
 *
 * Keep this list short and obviously fake. Adding a realm here is a deliberate act: if a real
 * one ever needs adding to make a test pass, the test is wrong, not this list.
 */
const PLACEHOLDER_REALMS = new Set(['abcd', 'efgh', 'wxyz']);

/** Any on-demand hostname, capturing the realm. */
const ON_DEMAND_HOSTNAME = /\b([a-z0-9]+)-([0-9]+)\.dx\.commercecloud\.salesforce\.com\b/gi;

/**
 * Any classic hostname, capturing the instance label.
 *
 * SFCC used `*.demandware.net` for years and plenty of instances still do, so a scan that
 * covered only the on-demand form was watching one of the two doors. A real client name got
 * through in exactly that way: a `development-na01-<client>.demandware.net` sat in a source
 * comment for twenty-nine commits while this test stayed green.
 *
 * The last dash-segment is the customer, which is the part that identifies somebody.
 */
const CLASSIC_HOSTNAME = /\b([a-z0-9][a-z0-9-]*)\.demandware\.net\b/gi;

/**
 * Customer segments allowed in a classic hostname, plus `host` for the redaction placeholder
 * (`<host>.demandware.net`) the diagnostics report produces.
 */
const PLACEHOLDER_CUSTOMERS = new Set(['acme', 'example', 'host']);

const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.js',
  '.cjs',
  '.mjs',
  '.json',
  '.md',
  '.yml',
  '.yaml',
  '.txt',
]);

function collectTextFiles(directory: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRECTORIES.has(entry.name)) {
        collectTextFiles(path.join(directory, entry.name), found);
      }
    } else if (entry.isFile() && TEXT_EXTENSIONS.has(path.extname(entry.name))) {
      found.push(path.join(directory, entry.name));
    }
  }
  return found;
}

describe('publish hygiene (A5, PRD §8)', () => {
  const files = collectTextFiles(REPO_ROOT);

  it('scans a meaningful number of files', () => {
    // Guards against the scan silently walking nothing and passing vacuously.
    expect(files.length).toBeGreaterThan(5);
  });

  it('contains no non-placeholder sandbox hostnames', () => {
    const offenders: string[] = [];

    for (const file of files) {
      const contents = fs.readFileSync(file, 'utf8');
      for (const match of contents.matchAll(ON_DEMAND_HOSTNAME)) {
        const realm = (match[1] as string).toLowerCase();
        if (!PLACEHOLDER_REALMS.has(realm)) {
          offenders.push(`${path.relative(REPO_ROOT, file)}: ${match[0]}`);
        }
      }

      for (const match of contents.matchAll(CLASSIC_HOSTNAME)) {
        const label = (match[1] as string).toLowerCase();
        const customer = label.slice(label.lastIndexOf('-') + 1);
        if (!PLACEHOLDER_CUSTOMERS.has(customer)) {
          offenders.push(`${path.relative(REPO_ROOT, file)}: ${match[0]}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('ships no committed dw.json', () => {
    const committed = files.filter((file) => path.basename(file) === 'dw.json');
    expect(committed.map((file) => path.relative(REPO_ROOT, file))).toEqual([]);
  });

  it('ships no sandbox list with entries', () => {
    // A committed example list is fine; a populated one means someone's real setup leaked.
    const listFiles = files.filter((file) => path.basename(file) === 'sandboxes.json');
    for (const file of listFiles) {
      const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
      const entries = (parsed as { sandboxes?: unknown[] }).sandboxes ?? [];
      expect({ file: path.relative(REPO_ROOT, file), count: entries.length }).toEqual({
        file: path.relative(REPO_ROOT, file),
        count: 0,
      });
    }
  });
});
