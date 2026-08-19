/**
 * Managed / locked-down laptop behaviour (PRD §7.1).
 *
 * The target audience largely works on corporate machines with no admin rights, EDR that
 * blocks child processes, AppLocker or PowerShell Constrained Language Mode, and a
 * `%USERPROFILE%` redirected to a network share. The tool must degrade to *reduced function*,
 * never to an error dialog on startup.
 */

import * as fs from 'fs';
import * as path from 'path';
import {
  CONFIG_DIR_ENV_VAR,
  loadSandboxes,
  projectSandboxListPath,
  userConfigDir,
  userSandboxListPath,
} from '../src/sandboxes';
import { cleanupTempDirs, makeTempDir, writeFile } from './helpers';

afterAll(cleanupTempDirs);

describe('configuration directory override', () => {
  const original = process.env[CONFIG_DIR_ENV_VAR];

  afterEach(() => {
    if (original === undefined) {
      delete process.env[CONFIG_DIR_ENV_VAR];
    } else {
      process.env[CONFIG_DIR_ENV_VAR] = original;
    }
  });

  it('honours DW_JSON_MANAGER_HOME when no explicit home is given', () => {
    const elsewhere = makeTempDir('dwjm-redirected-');
    process.env[CONFIG_DIR_ENV_VAR] = elsewhere;

    expect(userConfigDir()).toBe(elsewhere);
    expect(userSandboxListPath()).toBe(path.join(elsewhere, 'sandboxes.json'));
  });

  it('reads the user list from the overridden location', () => {
    const elsewhere = makeTempDir('dwjm-redirected-');
    process.env[CONFIG_DIR_ENV_VAR] = elsewhere;
    writeFile(
      path.join(elsewhere, 'sandboxes.json'),
      JSON.stringify({ sandboxes: [{ id: 'personal', hostname: 'abcd-001' }] }),
    );

    const list = loadSandboxes({ projectDir: makeTempDir() });
    expect(list.sandboxes.map((s) => s.id)).toEqual(['personal']);
  });

  it('lets an explicit home directory win, so callers stay in control', () => {
    process.env[CONFIG_DIR_ENV_VAR] = makeTempDir('dwjm-redirected-');
    expect(userConfigDir('/home/dev')).toBe(path.join('/home/dev', '.dw-json-manager'));
  });

  it('ignores an empty override rather than writing to the filesystem root', () => {
    process.env[CONFIG_DIR_ENV_VAR] = '   ';
    expect(userConfigDir()).not.toBe('   ');
    expect(userConfigDir().endsWith('.dw-json-manager')).toBe(true);
  });
});

describe('degrades to reduced function, never to a crash', () => {
  it('survives a home directory that does not exist', () => {
    const missing = path.join(makeTempDir(), 'redirected-to-an-offline-share');
    expect(() => loadSandboxes({ homeDir: missing })).not.toThrow();
    expect(loadSandboxes({ homeDir: missing }).sandboxes).toEqual([]);
  });

  it('survives a project directory that does not exist', () => {
    const missing = path.join(makeTempDir(), 'nope');
    expect(loadSandboxes({ homeDir: makeTempDir(), projectDir: missing }).sandboxes).toEqual([]);
  });

  it('still offers the project list when the user list is unreadable', () => {
    // A network-redirected home that is offline: the team list must still work.
    const homeDir = path.join(makeTempDir(), 'offline-share');
    const projectDir = makeTempDir();
    writeFile(
      projectSandboxListPath(projectDir),
      JSON.stringify({ sandboxes: [{ id: 'team', hostname: 'abcd-001' }] }),
    );

    const list = loadSandboxes({ homeDir, projectDir });
    expect(list.sandboxes.map((s) => s.id)).toEqual(['team']);
  });

  it('reports a directory where a list file was expected, without throwing', () => {
    const homeDir = makeTempDir();
    // Simulate a path that exists but cannot be read as a file.
    fs.mkdirSync(userConfigDir(homeDir), { recursive: true });
    fs.mkdirSync(userSandboxListPath(homeDir), { recursive: true });

    const list = loadSandboxes({ homeDir });
    expect(list.sandboxes).toEqual([]);
    expect(list.problems).toHaveLength(1);
  });
});

describe('no privileged operations', () => {
  it('core never spawns a process or opens a socket', () => {
    // The extension must run under EDR that blocks child processes and on machines with no
    // admin rights, so this is an architectural constraint, not a preference.
    const sourceDir = path.resolve(__dirname, '..', 'src');
    const sources: string[] = [];

    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.name.endsWith('.ts')) {
          sources.push(fs.readFileSync(full, 'utf8'));
        }
      }
    };
    walk(sourceDir);

    const forbidden = /require\(['"](child_process|http|https|net|tls|dns|dgram)['"]\)|from ['"](child_process|http|https|net|tls|dns|dgram)['"]/;
    const offenders = sources.filter((contents) => forbidden.test(contents));

    expect(offenders).toHaveLength(0);
  });
});
