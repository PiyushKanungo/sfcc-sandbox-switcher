/**
 * Smoke-test the *built bundle*, not the source.
 *
 * Every other test imports TypeScript directly, which means they all passed while the
 * shipped artifact was broken: `jsonc-parser`'s UMD entry point does dynamic `require()`
 * calls that esbuild cannot follow, so the bundle threw MODULE_NOT_FOUND on load and VS Code
 * showed the extension stuck forever on "Activating...". That is exactly the failure a user
 * sees and no source-level test can catch.
 *
 * So this one requires `dist/extension.js` — the same file that goes into the .vsix — and
 * actually activates it.
 */

import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { REALISTIC_DW_JSON, cleanupTempDirs, makeTempDir, writeFile } from '../../core/test/helpers';
import { installLauncher, launcherFile } from '../src/ai/launcher';
import * as mock from './vscode-mock';

const BUNDLE = path.resolve(__dirname, '..', 'dist', 'extension.js');

afterAll(cleanupTempDirs);

describe('the shipped bundle', () => {
  it('exists — run `npm run build` first if this fails', () => {
    expect(fs.existsSync(BUNDLE)).toBe(true);
  });

  it('loads without throwing', () => {
    // A missing transitive module surfaces here, before any of our code runs.
    expect(() => require(BUNDLE)).not.toThrow();
  });

  it('exports activate and deactivate', () => {
    const extension = require(BUNDLE);
    expect(typeof extension.activate).toBe('function');
    expect(typeof extension.deactivate).toBe('function');
  });

  it('activates against a real project and renders the status bar', () => {
    mock.resetMock();
    mock.registeredCommands.clear();

    const dir = makeTempDir('dwjm-bundle-');
    writeFile(path.join(dir, 'dw.json'), REALISTIC_DW_JSON);
    mock.setWorkspaceFolder(dir);

    const extension = require(BUNDLE);
    const context = {
      secrets: new mock.TestSecretStorage(),
      subscriptions: [],
    };

    expect(() => extension.activate(context)).not.toThrow();

    // The whole point of the product: the indicator is showing the active instance.
    expect(mock.lastStatusBarItem?.visible).toBe(true);
    expect(mock.lastStatusBarItem?.text).toContain('abcd-001');
    expect(mock.lastStatusBarItem?.text).toContain('version1');
  });

  it('registers every contributed command', () => {
    mock.resetMock();
    mock.registeredCommands.clear();

    const dir = makeTempDir('dwjm-bundle-');
    writeFile(path.join(dir, 'dw.json'), REALISTIC_DW_JSON);
    mock.setWorkspaceFolder(dir);

    require(BUNDLE).activate({ secrets: new mock.TestSecretStorage(), subscriptions: [] });

    // These must match package.json's contributes.commands, or the palette entries break.
    const manifest = require('../package.json') as { contributes: { commands: Array<{ command: string }> } };
    const declared = manifest.contributes.commands.map((entry) => entry.command).sort();

    expect([...mock.registeredCommands.keys()].sort()).toEqual(declared);
  });

  it('requires nothing beyond vscode and Node built-ins', () => {
    // The managed-laptop guarantee (PRD §7.1), asserted against the artifact rather than the
    // source: no child_process, no network, nothing to resolve from node_modules at runtime.
    const source = fs.readFileSync(BUNDLE, 'utf8');
    const required = [...source.matchAll(/require\(["']([^"']+)["']\)/g)].map((m) => m[1]);
    const external = [...new Set(required)].filter(
      (id) => id !== undefined && !id.startsWith('.') && !id.startsWith('/'),
    );

    expect(external.sort()).toEqual(['fs', 'os', 'path', 'vscode']);
  });

  it('stamps the sandbox command with the version', () => {
    const { version } = require('../package.json') as { version: string };
    const command = fs.readFileSync(path.join(path.dirname(BUNDLE), 'sandbox.js'), 'utf8');
    expect(command.startsWith(`/* sfcc-sandbox-switcher ${version} */`)).toBe(true);
  });

  it('ships a sandbox command that really runs', () => {
    const home = makeTempDir('dwjm cmd ');
    installLauncher(home, path.join(path.dirname(BUNDLE), 'sandbox.js'));
    // Through a shell, which is how AI tools run it, from a folder with a space in its name.
    const result = spawnSync(`"${launcherFile(home)}" status`, { shell: true, encoding: 'utf8' });
    expect(result.stdout).toContain('open in VS Code');
    expect(result.status).toBe(1);
  });

  it.each(['sandbox.js', 'uninstall.js'])('%s requires nothing beyond Node built-ins', (name) => {
    const source = fs.readFileSync(path.join(path.dirname(BUNDLE), name), 'utf8');
    const required = [...source.matchAll(/require\(["']([^"']+)["']\)/g)].map((m) => m[1]);
    expect(required.filter((id) => !['fs', 'os', 'path'].includes(id as string))).toEqual([]);
  });
});
